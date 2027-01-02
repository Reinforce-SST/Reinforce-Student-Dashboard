"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useMember } from "./useMember";

interface AdminModeContextType {
  isAdmin: boolean;
  isAdminMode: boolean;
  setAdminMode: (mode: boolean) => void;
  toggleAdminMode: () => void;
}

const AdminModeContext = createContext<AdminModeContextType>({
  isAdmin: false,
  isAdminMode: false,
  setAdminMode: () => {},
  toggleAdminMode: () => {},
});

export function AdminModeProvider({ children }: { children: ReactNode }) {
  const { profile } = useMember();
  const isAdmin = Boolean(profile?.is_admin);
  const [isAdminMode, setIsAdminMode] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window !== "undefined" && isAdmin) {
      const saved = localStorage.getItem("reinforce_admin_mode");
      if (saved === "true") {
        setIsAdminMode(true);
      }
    }
  }, [isAdmin]);

  const setAdminMode = useCallback((mode: boolean) => {
    if (!isAdmin) return;
    setIsAdminMode(mode);
    if (typeof window !== "undefined") {
      localStorage.setItem("reinforce_admin_mode", String(mode));
    }
  }, [isAdmin]);

  const toggleAdminMode = useCallback(() => {
    setAdminMode(!isAdminMode);
  }, [isAdminMode, setAdminMode]);

  const value = useMemo<AdminModeContextType>(
    () => ({
      isAdmin,
      isAdminMode: isAdmin && isAdminMode,
      setAdminMode,
      toggleAdminMode,
    }),
    [isAdmin, isAdminMode, setAdminMode, toggleAdminMode]
  );

  return (
    <AdminModeContext.Provider value={value}>
      {children}
    </AdminModeContext.Provider>
  );
}

export function useAdminMode() {
  return useContext(AdminModeContext);
}
