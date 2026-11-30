import { createContext } from "react";

export type Theme = "light" | "dark" | "system";

export type ThemeContextValue = {
    theme: Theme;
    resolvedTheme: "light" | "dark";
    setTheme: (theme: Theme) => void;
};

export const THEME_STORAGE_KEY = "voxmend-theme";

export const ThemeContext = createContext<ThemeContextValue | undefined>(
    undefined
);
