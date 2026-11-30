import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { Logo } from "@/components/brand/Logo";
import { buttonVariants } from "@/components/ui/button-variants";
import { cn } from "@/lib/utils";

export default function NotFoundPage() {
    return (
        <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
            <Logo />
            <p className="tc mt-12 text-sm text-muted-foreground">
                <s className="decoration-destructive decoration-2">00:04:04</s> 404
            </p>
            <h1 className="font-wide mt-3 text-4xl font-bold">
                <span className="hl">Page not found</span>
            </h1>
            <p className="mt-2 max-w-sm text-sm text-muted-foreground">
                This page doesn't exist. Maybe it was cut.
            </p>
            <Link to="/dashboard" className={cn(buttonVariants({ size: "xl" }), "mt-8")}>
                <ArrowLeft />
                Back to dashboard
            </Link>
        </div>
    );
}
