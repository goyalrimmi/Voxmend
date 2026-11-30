import { Suspense } from "react";
import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import { LoaderCircle } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { Logo } from "@/components/brand/Logo";
import { ThemeToggle } from "./ThemeToggle";
import { cn } from "@/lib/utils";

const navItems = [
    { to: "/dashboard", label: "Videos" },
    { to: "/upload", label: "Upload" },
];

function NavLinks() {
    return (
        <>
            {navItems.map(({ to, label }) => (
                <NavLink
                    key={to}
                    to={to}
                    className={({ isActive }) =>
                        cn(
                            "relative px-1 py-1 text-sm font-medium transition-colors",
                            isActive
                                ? "text-foreground after:absolute after:inset-x-0 after:-bottom-px after:h-[3px] after:bg-accent"
                                : "text-muted-foreground hover:text-foreground"
                        )
                    }
                >
                    {label}
                </NavLink>
            ))}
        </>
    );
}

export default function AppShell() {
    const { user, logout } = useAuth();
    const navigate = useNavigate();

    const handleLogout = () => {
        logout();
        navigate("/login", { replace: true });
    };

    return (
        <div className="min-h-screen bg-background">
            <header className="sticky top-0 z-30 border-b bg-background/92 backdrop-blur-sm">
                <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-6 px-4 sm:px-6 lg:px-8">
                    <Link to="/dashboard" aria-label="Voxmend home" className="shrink-0">
                        <Logo />
                    </Link>

                    <nav aria-label="Main" className="hidden items-stretch gap-5 self-stretch sm:flex [&>a]:flex [&>a]:items-center">
                        <NavLinks />
                    </nav>

                    <div className="ml-auto flex min-w-0 items-center gap-3 sm:gap-4">
                        <ThemeToggle className="hidden sm:inline-flex" />
                        <span className="hidden h-5 w-px bg-border sm:block" aria-hidden="true" />
                        <span
                            className="min-w-0 truncate text-sm font-medium"
                            title={user?.email}
                        >
                            {user?.name ?? "User"}
                        </span>
                        <button
                            type="button"
                            onClick={handleLogout}
                            aria-label="Log out"
                            className="shrink-0 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                        >
                            Log out
                        </button>
                    </div>
                </div>

                {/* Phones: nav and theme on a second row instead of a drawer. */}
                <div className="flex h-11 items-center justify-between border-t px-4 sm:hidden">
                    <nav aria-label="Main" className="flex items-stretch gap-5 self-stretch [&>a]:flex [&>a]:items-center">
                        <NavLinks />
                    </nav>
                    <ThemeToggle />
                </div>
            </header>

            <main className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 lg:px-8 lg:py-12">
                <Suspense
                    fallback={
                        <div className="flex min-h-[50vh] items-center justify-center text-muted-foreground">
                            <LoaderCircle className="size-5 animate-spin" aria-label="Loading" />
                        </div>
                    }
                >
                    <Outlet />
                </Suspense>
            </main>
        </div>
    );
}
