import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
    THEME_STORAGE_KEY,
    ThemeContext,
    type Theme,
} from "./theme-context";

const darkQuery = "(prefers-color-scheme: dark)";

function readStoredTheme(): Theme {
    try {
        const stored = localStorage.getItem(THEME_STORAGE_KEY);
        return stored === "light" || stored === "dark" ? stored : "system";
    } catch {
        return "system";
    }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
    const [theme, setThemeState] = useState<Theme>(readStoredTheme);
    const [systemDark, setSystemDark] = useState(
        () => window.matchMedia(darkQuery).matches
    );

    useEffect(() => {
        const media = window.matchMedia(darkQuery);
        const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);

        media.addEventListener("change", onChange);
        return () => media.removeEventListener("change", onChange);
    }, []);

    const resolvedTheme =
        theme === "system" ? (systemDark ? "dark" : "light") : theme;

    useEffect(() => {
        document.documentElement.classList.toggle("dark", resolvedTheme === "dark");
    }, [resolvedTheme]);

    const setTheme = useCallback((next: Theme) => {
        setThemeState(next);

        try {
            localStorage.setItem(THEME_STORAGE_KEY, next);
        } catch {
            // Storage can be unavailable (private mode); the theme still applies.
        }
    }, []);

    const value = useMemo(
        () => ({ theme, resolvedTheme, setTheme }),
        [theme, resolvedTheme, setTheme]
    );

    return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
