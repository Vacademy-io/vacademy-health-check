import { createContext, useContext } from "react";
import type { DecodedToken } from "@/types/api";
import type { SignInTokens, StepChallenge } from "@/lib/sign-in-step";

export interface AuthContextValue {
  user: DecodedToken | null;
  isAuthenticated: boolean;
  /** Signs in, or answers the challenge to finish with finishSignIn. */
  login: (username: string, password: string, instituteId: string) => Promise<StepChallenge | null>;
  /** Starts the session with the tokens the second step answered. */
  finishSignIn: (tokens: SignInTokens) => Promise<void>;
  logout: () => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
