import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';

const STORAGE_KEY = 'smart_hosto_festive_mode';

export type FestiveIntensity = 'full' | 'clinical';

interface FestiveAmbianceContextValue {
  isFestive: boolean;
  toggleFestive: () => void;
  setFestive: (value: boolean) => void;
  prefersReducedMotion: boolean;
  intensity: FestiveIntensity;
  setIntensity: (intensity: FestiveIntensity) => void;
  applyFacilityDefault: (facilityDefault?: boolean) => void;
}

const FestiveAmbianceContext = createContext<FestiveAmbianceContextValue | null>(null);

export const FestiveAmbianceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [isFestive, setIsFestiveState] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'true') return true;
      if (saved === 'false') return false;
      // Fallback to cached hospital facility default if user has not chosen yet
      const rawCfg = localStorage.getItem('hospital_config');
      if (rawCfg) {
        const cfg = JSON.parse(rawCfg);
        if (typeof cfg?.festiveModeDefault === 'boolean') {
          return cfg.festiveModeDefault;
        }
      }
    } catch {
      // ignore storage errors
    }
    return false;
  });

  const [intensity, setIntensity] = useState<FestiveIntensity>('full');

  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handler = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener?.('change', handler);
    return () => mq.removeEventListener?.('change', handler);
  }, []);

  // Sync root HTML classes for global CSS styling & clinical readability protection
  useEffect(() => {
    const root = document.documentElement;
    if (isFestive) {
      root.classList.add('festive-mode');
    } else {
      root.classList.remove('festive-mode');
    }
  }, [isFestive]);

  useEffect(() => {
    const root = document.documentElement;
    if (isFestive && intensity === 'clinical') {
      root.classList.add('festive-clinical');
    } else {
      root.classList.remove('festive-clinical');
    }
  }, [isFestive, intensity]);

  const setFestive = useCallback((value: boolean) => {
    setIsFestiveState(value);
    try {
      localStorage.setItem(STORAGE_KEY, String(value));
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleFestive = useCallback(() => {
    setIsFestiveState(prev => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  // Apply facility default from Firestore only if the current user has not manually overridden it
  const applyFacilityDefault = useCallback((facilityDefault?: boolean) => {
    if (typeof facilityDefault !== 'boolean') return;
    try {
      const userOverride = localStorage.getItem(STORAGE_KEY);
      if (userOverride === null) {
        setIsFestiveState(facilityDefault);
      }
    } catch {
      // ignore
    }
  }, []);

  return (
    <FestiveAmbianceContext.Provider
      value={{
        isFestive,
        toggleFestive,
        setFestive,
        prefersReducedMotion,
        intensity,
        setIntensity,
        applyFacilityDefault,
      }}
    >
      {children}
    </FestiveAmbianceContext.Provider>
  );
};

export const useFestiveAmbiance = (): FestiveAmbianceContextValue => {
  const ctx = useContext(FestiveAmbianceContext);
  if (!ctx) {
    return {
      isFestive: false,
      toggleFestive: () => {},
      setFestive: () => {},
      prefersReducedMotion: false,
      intensity: 'full',
      setIntensity: () => {},
      applyFacilityDefault: () => {},
    };
  }
  return ctx;
};
