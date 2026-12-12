import { Suspense, type ReactNode } from "react";
import { Navigate, Outlet, Route, Routes } from "react-router";
import AnalyticsPage from "@app/analytics/page";
import ApprovalsPage from "@app/approvals/page";
import PeoplePage from "@app/people/page";
import PlannedCarePage from "@app/planned-care/page";
import UserForm from "@app/settings/page";
import TasksPage from "@app/tasks/page";
import TimelinePage from "@app/timeline/page";
import { CarePlanner } from "@modules/DashboardPage/components/CarePlanner/CarePlanner";
import { DashboardPage } from "@modules/DashboardPage/DashboardPage";
import { FullScreenDayPlanPage } from "@modules/DashboardPage/FullScreenDayPlanPage";
import { EditPage } from "@modules/EditPage/EditPage";
import { Lobby } from "@platform/Lobby";
import { PlatformAppShell } from "@platform/PlatformAppShell";
import { PlatformLanguageProvider } from "@platform/PlatformLanguageProvider";
import { PlatformSettings } from "@platform/PlatformSettings";
import { CareLayout } from "./pages/CareLayout";
import { LoginPage } from "./pages/LoginPage";
import { RequireUser, useCurrentUser } from "./pages/RequireUser";

function Lazy({ children }: { children: ReactNode }) {
  return <Suspense fallback={null}>{children}</Suspense>;
}

function SettingsPage() {
  const user = useCurrentUser();
  return (
    <PlatformAppShell app="settings" title="Ustawienia">
      <PlatformSettings initialUser={user} />
    </PlatformAppShell>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireUser />}>
        <Route
          element={
            <PlatformLanguageProvider>
              <Outlet />
            </PlatformLanguageProvider>
          }
        >
          <Route path="/" element={<Lobby />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/alternating-care" element={<CareLayout />}>
            <Route index element={<Lazy><DashboardPage /></Lazy>} />
            <Route path="add" element={<DashboardPage mobileView="add" />} />
            <Route path="calendar" element={<DashboardPage mobileView="calendar" />} />
            <Route path="analytics" element={<Lazy><AnalyticsPage /></Lazy>} />
            <Route path="approvals" element={<ApprovalsPage />} />
            <Route path="day-plan" element={<Lazy><FullScreenDayPlanPage /></Lazy>} />
            <Route path="edit" element={<Lazy><EditPage /></Lazy>} />
            <Route path="expenses" element={<Lazy><TimelinePage section="expenses" /></Lazy>} />
            <Route path="people" element={<PeoplePage key="platform-people" />} />
            <Route path="plan" element={<Lazy><CarePlanner /></Lazy>} />
            <Route path="planned-care" element={<PlannedCarePage />} />
            <Route path="settings" element={<UserForm key="platform-settings" />} />
            <Route path="tasks" element={<TasksPage />} />
            <Route path="timeline" element={<Lazy><TimelinePage /></Lazy>} />
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
