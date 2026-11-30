import {
  BrowserRouter,
  NavLink,
  Navigate,
  Route,
  Routes,
} from "react-router-dom";
import { AppDataProvider, useApp } from "./state/AppDataContext";
import Dashboard from "./views/Dashboard";
import Onboarding from "./views/Onboarding";
import ProblemPage from "./views/ProblemPage";
import Settings from "./views/Settings";
import TopicView from "./views/TopicView";

function Home() {
  const { data } = useApp();
  return data?.plan ? <Dashboard /> : <Onboarding />;
}

function Brand() {
  return (
    <span className="brand">
      <svg
        className="brand-glyph"
        width="20"
        height="14"
        viewBox="0 0 32 22"
        aria-hidden="true"
      >
        <path
          d="M2 15 C 8 15, 8 6, 14 6 S 20 15, 26 15"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <circle cx="28" cy="15" r="3.5" fill="currentColor" />
      </svg>
      Leet Journey
    </span>
  );
}

function Shell() {
  return (
    <div className="shell">
      <header className="topbar">
        <Brand />
        <nav>
          <NavLink to="/" end>
            Journey
          </NavLink>
          <NavLink to="/settings">Settings</NavLink>
        </nav>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/topic/:topicId" element={<TopicView />} />
          <Route path="/problem/:id" element={<ProblemPage />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter basename="/leet-journey">
      <AppDataProvider>
        <Shell />
      </AppDataProvider>
    </BrowserRouter>
  );
}
