import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { UnitSystem } from '../../shared/types.ts';

interface UnitsContextValue {
  units: UnitSystem;
  setUnits: (u: UnitSystem) => void;
  toggleUnits: () => void;
}

const UnitsContext = createContext<UnitsContextValue>({
  units: 'imperial',
  setUnits: () => {},
  toggleUnits: () => {},
});

const STORAGE_KEY = 'snowtracker:units';

export const UnitsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [units, setUnitsState] = useState<UnitSystem>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return saved === 'metric' ? 'metric' : 'imperial';
    } catch {
      return 'imperial';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, units);
    } catch {
      // ignore storage errors
    }
  }, [units]);

  const setUnits = useCallback((u: UnitSystem) => setUnitsState(u), []);
  const toggleUnits = useCallback(
    () => setUnitsState((prev) => (prev === 'imperial' ? 'metric' : 'imperial')),
    []
  );

  return (
    <UnitsContext.Provider value={{ units, setUnits, toggleUnits }}>
      {children}
    </UnitsContext.Provider>
  );
};

export function useUnits(): UnitsContextValue {
  return useContext(UnitsContext);
}
