import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { LoaderCircle } from "lucide-react";
import ProtectedRoute from "../components/ProtectedRoute";
import PublicRoute from "../components/PublicRoute";
import AppShell from "../components/layout/AppShell";

// Each page is its own chunk, so the login screen doesn't download the
// dashboard (and vice versa).
const LoginPage = lazy(() => import("../pages/LoginPage"));
const RegisterPage = lazy(() => import("../pages/RegisterPage"));
const DashboardPage = lazy(() => import("../pages/DashboardPage"));
const UploadPage = lazy(() => import("../pages/UploadPage"));
const VideoStatusPage = lazy(() => import("../pages/VideoStatusPage"));
const NotFoundPage = lazy(() => import("../pages/NotFoundPage"));

function PageFallback() {
    return (
        <div className="flex min-h-[50vh] items-center justify-center text-muted-foreground">
            <LoaderCircle className="size-5 animate-spin" aria-label="Loading" />
        </div>
    );
}

export default function AppRoutes() {
    return (
        <Suspense fallback={<PageFallback />}>
            <Routes>
                {/* Signed-in users go to the dashboard, everyone else to login. */}
                <Route path="/" element={<Navigate to="/dashboard" replace />} />

                <Route element={<PublicRoute />}>
                    <Route path="/login" element={<LoginPage />} />
                    <Route path="/register" element={<RegisterPage />} />
                </Route>

                <Route element={<ProtectedRoute />}>
                    <Route element={<AppShell />}>
                        <Route path="/dashboard" element={<DashboardPage />} />
                        <Route path="/upload" element={<UploadPage />} />
                        <Route path="/videos/:id" element={<VideoStatusPage />} />
                    </Route>
                </Route>

                <Route path="*" element={<NotFoundPage />} />
            </Routes>
        </Suspense>
    );
}
