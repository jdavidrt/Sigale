import { useState } from "react";
import { useLanguage } from "../../context/LanguageContext";
import guideHtml from "./aguita-lead.html?raw";
import styles from "./MicrokorgPage.module.css";

// Hidden, unlinked page. The password gate is cosmetic (it ships in the
// bundle) — fine for this educational guide, not for anything private.
const PASSWORD = "ITAWA";
const UNLOCK_KEY = "microkorg1-unlocked";

// The guide is a self-contained document with global CSS and document-level
// key handlers, so it runs inside a srcDoc iframe. Never serve it as a
// static navigable file: the service worker caches navigation responses as
// /index.html and would poison the app shell.
export function MicrokorgPage() {
  const { t } = useLanguage();
  const [unlocked, setUnlocked] = useState(() => sessionStorage.getItem(UNLOCK_KEY) === "1");
  const [value, setValue] = useState("");
  const [wrong, setWrong] = useState(false);

  const submit = (e) => {
    e.preventDefault();
    if (value.trim().toUpperCase() === PASSWORD) {
      sessionStorage.setItem(UNLOCK_KEY, "1");
      setUnlocked(true);
    } else {
      setWrong(true);
    }
  };

  return (
    <>
      <meta name="robots" content="noindex, nofollow" />
      {unlocked ? (
        <iframe
          className={styles.frame}
          srcDoc={guideHtml}
          title="Aguita Lead · microKORG"
          onLoad={(e) => e.currentTarget.contentWindow?.focus()}
        />
      ) : (
        <form className={styles.gate} onSubmit={submit}>
          <input
            className="input"
            type="password"
            value={value}
            onChange={(e) => { setValue(e.target.value); setWrong(false); }}
            placeholder={t("password")}
            aria-label={t("password")}
            autoFocus
          />
          {wrong && <p className={styles.error}>{t("microkorgWrongPassword")}</p>}
          <button className="btn" type="submit">{t("logIn")}</button>
        </form>
      )}
    </>
  );
}
