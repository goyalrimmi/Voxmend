import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { Logo } from "@/components/brand/Logo";
import { buttonVariants } from "@/components/ui/button-variants";
import { cn } from "@/lib/utils";

export default function NotFoundPage() {
    return (
        <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
            <Logo />
            <p className="mt-10 text-sm font-semibold text-primary">404</p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight">Page not found</h1>
            <p className="mt-2 max-w-sm text-sm text-muted-foreground">
                The page you're looking for doesn't exist or has been moved.
            </p>
            <Link to="/dashboard" className={cn(buttonVariants({ size: "xl" }), "mt-8")}>
                <ArrowLeft />
                Back to dashboard
            </Link>
        </div>
    );
}
