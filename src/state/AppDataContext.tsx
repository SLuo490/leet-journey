/**
 * Browser-side state: loads AppData from IndexedDB, exposes actions that apply
 * pure-function transitions and persist the result. Content is a static import
 * — read-only, never mutated (SPEC §3 principle 1).
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import contentDoc from "../data/content.json";
import type {
  AppData,
  ContentDoc,
  PlanInputs,
  ProgressRecord,
  SolveQuality,
} from "../types";
import { generatePlan, type GenerateResult } from "../lib/generator";
import { completeReview } from "../lib/review";
import {
  createDefaultAppData,
  createIndexedDbStorage,
  importJson,
  type Storage,
} from "../lib/storage";
import { todayISO } from "../lib/dates";

const content = contentDoc as unknown as ContentDoc;

interface AppContextValue {
  ready: boolean;
  data: AppData | null;
  content: ContentDoc;
  completeOnboarding(inputs: PlanInputs): GenerateResult;
  repace(inputs: PlanInputs): GenerateResult;
  start(id: number): void;
  solve(id: number, quality: SolveQuality): void;
  markStuck(id: number): void;
  park(id: number): void;
  unpark(id: number): void;
  setNotes(id: number, notes: string): void;
  setDailyReviewCap(cap: number): void;
  /** Returns a validation error string, or null on success. */
  importData(text: string): string | null;
  cleanOrphans(): number;
}

const AppContext = createContext<AppContextValue | null>(null);

function freshRecord(problemId: number, now: string): ProgressRecord {
  return {
    problemId,
    state: "not_started",
    parked: false,
    reviewCount: 0,
    lastTouchedAt: now,
    notes: "",
  };
}

export function AppDataProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<AppData | null>(null);
  // dataRef is the source of truth for mutations: computing the next state and
  // persisting it outside the setState updater keeps updates idempotent under
  // StrictMode's double-invocation.
  const dataRef = useRef<AppData | null>(null);
  const storageRef = useRef<Storage | null>(null);
  if (storageRef.current === null)
    storageRef.current = createIndexedDbStorage();

  useEffect(() => {
    let cancelled = false;
    const fresh = () => createDefaultAppData(content.version);
    void storageRef
      .current!.load()
      .then((loaded) => {
        if (cancelled) return;
        const next = loaded ?? fresh();
        dataRef.current = next;
        setData(next);
      })
      .catch(() => {
        // Unreadable DB: start fresh rather than brick the app. The user's export
        // file (if any) is their recovery path — surface it in settings.
        if (cancelled) return;
        const next = fresh();
        dataRef.current = next;
        setData(next);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const mutate = useCallback((fn: (current: AppData) => AppData) => {
    const current = dataRef.current;
    if (current === null) return;
    const next = fn(current);
    dataRef.current = next;
    setData(next);
    void storageRef.current!.save(next).catch((err) => {
      // Persistence failure: keep the in-memory state; the user can still export.
      console.error("failed to persist app data", err);
    });
  }, []);

  const upsert = (current: AppData, id: number): ProgressRecord =>
    current.progress[id] ?? freshRecord(id, todayISO());

  const value = useMemo<AppContextValue | null>(() => {
    if (data === null) return null;
    return {
      ready: true,
      data,
      content,
      completeOnboarding(inputs) {
        const result = generatePlan(inputs, content);
        mutate((current) => ({
          ...current,
          plan: result.plan,
          contentVersion: content.version,
        }));
        return result;
      },
      repace(inputs) {
        const result = generatePlan(inputs, content, {
          repace: true,
          progress: data.progress,
        });
        // All ProgressRecords are preserved and re-joined by ID (SPEC §6.3) —
        // and so is the journey's identity: re-pace keeps the original id and
        // start date, so "since" doesn't reset to the re-pace day.
        mutate((current) => ({
          ...current,
          plan: {
            ...result.plan,
            id: current.plan?.id ?? result.plan.id,
            createdAt: current.plan?.createdAt ?? result.plan.createdAt,
          },
        }));
        return result;
      },
      start(id) {
        mutate((current) => ({
          ...current,
          progress: {
            ...current.progress,
            [id]: {
              ...upsert(current, id),
              state: "in_progress",
              lastTouchedAt: todayISO(),
            },
          },
        }));
      },
      solve(id, quality) {
        mutate((current) => {
          const record = upsert(current, id);
          const now = todayISO();
          // A due review re-solve advances the ladder; a fresh solve starts it.
          const next =
            record.state === "solved" && !record.graduatedAt
              ? completeReview(record, { result: "solved", quality }, now)
              : {
                  ...record,
                  state: "solved" as const,
                  solveQuality: quality,
                  reviewCount: 0,
                  lastTouchedAt: now,
                  stuckSince: undefined,
                };
          return { ...current, progress: { ...current.progress, [id]: next } };
        });
      },
      markStuck(id) {
        mutate((current) => ({
          ...current,
          progress: {
            ...current.progress,
            [id]: {
              ...upsert(current, id),
              state: "stuck",
              stuckSince: todayISO(),
              lastTouchedAt: todayISO(),
            },
          },
        }));
      },
      park(id) {
        mutate((current) => ({
          ...current,
          progress: {
            ...current.progress,
            [id]: {
              ...upsert(current, id),
              parked: true,
              parkedAt: todayISO(),
              lastTouchedAt: todayISO(),
            },
          },
        }));
      },
      unpark(id) {
        mutate((current) => ({
          ...current,
          progress: {
            ...current.progress,
            [id]: {
              ...upsert(current, id),
              parked: false,
              lastTouchedAt: todayISO(),
            },
          },
        }));
      },
      setNotes(id, notes) {
        mutate((current) => ({
          ...current,
          progress: {
            ...current.progress,
            [id]: { ...upsert(current, id), notes },
          },
        }));
      },
      setDailyReviewCap(cap) {
        mutate((current) => ({
          ...current,
          settings: {
            ...current.settings,
            dailyReviewCap: Math.max(0, Math.floor(cap)),
          },
        }));
      },
      importData(text) {
        try {
          const incoming = importJson(text);
          mutate((current) => ({
            ...incoming,
            contentVersion: current.contentVersion,
          }));
          return null;
        } catch (err) {
          return err instanceof Error ? err.message : "invalid export file";
        }
      },
      cleanOrphans() {
        let removed = 0;
        mutate((current) => {
          const known = new Set(content.problems.map((p) => p.id));
          const progress: Record<number, ProgressRecord> = {};
          for (const [id, record] of Object.entries(current.progress)) {
            if (known.has(Number(id))) progress[Number(id)] = record;
            else removed++;
          }
          return { ...current, progress };
        });
        return removed;
      },
    };
  }, [data, mutate]);

  if (value === null)
    return <div className="loading">Loading your journey…</div>;
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (value === null)
    throw new Error("useApp must be used inside <AppDataProvider>");
  return value;
}
