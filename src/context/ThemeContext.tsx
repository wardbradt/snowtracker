import React, { createContext, useCallback, useContext, useState } from 'react';

export type Theme = 'dark' | 'light';

interface ThemeContextValue {
  theme: Theme;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({ theme: 'dark', toggleTheme: () => {} });

/** index.html reads this too, before the app has loaded. */
export const THEME_KEY = 'snowtracker:theme';

/** The colors of the browser's own bar. The light one is also in index.html. */
const BROWSER_BAR: Record<Theme, string> = { dark: '#070d1b', light: '#ffffff' };

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setTheme] = useState<Theme>(() =>
    document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
  );

  const toggleTheme = useCallback(() => {
    const page = document.documentElement;
    const next = page.dataset.theme === 'light' ? 'dark' : 'light';
    // Everything in CSS follows this attribute. The state is for the rest, such as the map tiles.
    // Without transitions, or buttons and cards would fade after the page around them has already changed.
    page.classList.add('switching-theme');
    page.dataset.theme = next;
    void page.offsetHeight; // Applies the new colors while transitions are off.
    page.classList.remove('switching-theme');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BROWSER_BAR[next]);
    setTheme(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  return <ThemeContext.Provider value={{ theme, toggleTheme }}>{children}</ThemeContext.Provider>;
};

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
