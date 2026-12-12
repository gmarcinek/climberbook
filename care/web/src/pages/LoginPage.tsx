import { useSearchParams } from "react-router";
import { loginUrl } from "@lib/auth";
import styles from "./AuthPage.module.css";

const errors: Record<string, string> = {
  "not-invited":
    "Ten adres e-mail nie został jeszcze zaproszony do aplikacji. Poproś drugiego opiekuna o zaproszenie (Ludzie → Zaproś opiekuna) i zaloguj się tym samym adresem.",
};

export function LoginPage() {
  const [params] = useSearchParams();
  const returnTo = params.get("returnTo") ?? "/";
  const error = errors[params.get("error") ?? ""];

  return (
    <main className={styles.authPage} style={pageStyle}>
      <section style={cardStyle}>
        <p style={{ margin: 0, color: "#6b665e", fontSize: "0.8rem" }}>
          OPIEKA NAPRZEMIENNA
        </p>
        <h1 style={{ margin: "8px 0 10px", fontSize: "1.8rem" }}>Zaloguj się</h1>
        <p style={{ margin: "0 0 24px", color: "#4e5954", lineHeight: 1.5 }}>
          Zaloguj się kodem wysłanym na zaproszony adres e-mail albo kontem Google z tym adresem.
        </p>
        <a href={loginUrl(returnTo.startsWith("/") ? returnTo : "/")} style={buttonStyle}>
          Zaloguj się
        </a>
        {error ? <p style={errorStyle}>{error}</p> : null}
      </section>
    </main>
  );
}

const pageStyle = {
  minHeight: "100vh",
  display: "grid",
  placeItems: "center",
  padding: "24px",
  background: "linear-gradient(145deg, #f5eee6 0%, #e7f0ec 48%, #e9edf8 100%)",
};

const cardStyle = {
  width: "min(100%, 380px)",
  padding: "32px",
  border: "1px solid rgba(37, 52, 49, 0.18)",
  borderRadius: "8px",
  background: "rgba(255, 255, 255, 0.9)",
  boxShadow: "0 18px 44px rgba(41, 57, 51, 0.16)",
};

const buttonStyle = {
  display: "grid",
  placeItems: "center",
  minHeight: "44px",
  borderRadius: "6px",
  background: "#19362d",
  color: "#ffffff",
  fontSize: "0.98rem",
  fontWeight: 700,
  textDecoration: "none",
};

const errorStyle = { margin: "16px 0 0", color: "#8b2e28", lineHeight: 1.5 };
