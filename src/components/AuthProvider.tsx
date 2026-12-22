import { useState, useCallback, useEffect, type ReactNode } from "react";
import { AuthContext, type AuthContextValue } from "@/hooks/use-auth";
import {
  login as authLogin,
  logout as authLogout,
  getCurrentUser,
  setTokens,
  getToken,
} from "@/lib/auth";
import type { SignInTokens } from "@/lib/sign-in-step";
import type { DecodedToken } from "@/types/api";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<DecodedToken | null>(() => getCurrentUser());

  useEffect(() => {
    setUser(getCurrentUser());
  }, []);

  const finishSignIn = useCallback(async (tokens: SignInTokens) => {
    setTokens(tokens.accessToken, tokens.refreshToken);

    // Small delay for cookie propagation
    await new Promise((r) => setTimeout(r, 50));

    const currentUser = getCurrentUser();
    setUser(currentUser);
  }, []);

  const login = useCallback(
    async (username: string, password: string, instituteId: string) => {
      // authLogin throws if the proxy rejects the account, so reaching this line
      // means the allowlist already approved it (see @/lib/portal-access).
      const answer = await authLogin(username, password, instituteId);
      if ("challenge" in answer) return answer.challenge;
      await finishSignIn(answer.tokens);
      return null;
    },
    [finishSignIn]
  );

  const logout = useCallback(() => {
    setUser(null);
    authLogout();
  }, []);

  const value: AuthContextValue = {
    user,
    isAuthenticated: !!user && !!getToken("accessToken"),
    login,
    finishSignIn,
    logout,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
