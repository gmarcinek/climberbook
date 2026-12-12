import "@styles/globals.css";
import "react-toastify/dist/ReactToastify.css";
import { Outlet } from "react-router";
import { ToastContainer } from "react-toastify";
import AppRoot from "@app/AppRoot";
import QueryClientContext from "@app/QueryClientContext";
import { ThemeRoot } from "@app/ThemeRoot";
import { CareLiveUpdates } from "@components/CareLiveUpdates/CareLiveUpdates";
import { useCurrentUser } from "./RequireUser";

export function CareLayout() {
  const user = useCurrentUser();

  return (
    <div className="alternatingCareRoot" style={{ fontFamily: "'Inter Variable', sans-serif" }}>
      <ThemeRoot>
        <QueryClientContext>
          <AppRoot initialUser={{ id: user.id, name: user.name }}>
            <CareLiveUpdates />
            <div>
              <Outlet />
            </div>
            <ToastContainer
              position="top-right"
              hideProgressBar
              closeOnClick
              pauseOnHover
              closeButton={false}
            />
          </AppRoot>
        </QueryClientContext>
      </ThemeRoot>
    </div>
  );
}
