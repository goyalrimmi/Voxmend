import { useState } from "react";
import { AuthContext, type User } from "./auth-context";
import type { ReactNode } from "react";

export const AuthProvider = ({
    children,
}: {
        children: ReactNode;
}) => {
    const [user, setUser] = useState<User | null>(() => {
        const storeduser = localStorage.getItem("user");

        return storeduser
            ? JSON.parse(storeduser)
            : null;
    });

    const [token, setToken] = useState<string | null>(
        localStorage.getItem("token")
    );

    const login = (token: string, user: User) => {
        localStorage.setItem("token", token);
        localStorage.setItem("user", JSON.stringify(user));
        setToken(token);
        setUser(user);
    };

    const logout = () => {
        localStorage.removeItem("token");
        localStorage.removeItem("user");
        setToken(null);
        setUser(null);
    }

    return (
        <AuthContext.Provider
            value={{
                user,
                token,
                login,
                logout,
            }}
        >
            {children}
        </AuthContext.Provider>
    );
};
