import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { LoaderCircle } from "lucide-react";
import { loginUser } from "@/api/auth.api";
import { useAuth } from "@/hooks/useAuth";
import { AuthLayout } from "@/components/layout/AuthLayout";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Alert } from "@/components/ui/alert";
import { getErrorMessage } from "@/lib/errors";

const loginSchema = z.object({
    email: z.email("Enter a valid email address"),
    password: z.string().min(1, "Enter your password"),
});

type LoginValues = z.infer<typeof loginSchema>;

export default function LoginPage() {
    const { login } = useAuth();
    const navigate = useNavigate();
    const [serverError, setServerError] = useState("");

    const {
        register,
        handleSubmit,
        formState: { errors, isSubmitting },
    } = useForm<LoginValues>({
        resolver: zodResolver(loginSchema),
        defaultValues: { email: "", password: "" },
    });

    const onSubmit = async (values: LoginValues) => {
        setServerError("");

        try {
            const data = await loginUser(values.email, values.password);
            login(data.token, data.user);
            navigate("/dashboard", { replace: true });
        } catch (error) {
            setServerError(getErrorMessage(error, "Could not sign you in. Please try again."));
        }
    };

    return (
        <AuthLayout
            title="Sign in"
            description="Pick up where you left off with your recordings."
            footer={
                <>
                    New here?{" "}
                    <Link to="/register" className="font-medium text-foreground underline decoration-accent decoration-2 underline-offset-4 hover:decoration-foreground">
                        Create an account
                    </Link>
                </>
            }
        >
            <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-5">
                {serverError && <Alert variant="error">{serverError}</Alert>}

                <FormField
                    label="Email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    autoFocus
                    error={errors.email?.message}
                    {...register("email")}
                />
                <FormField
                    label="Password"
                    type="password"
                    autoComplete="current-password"
                    placeholder="••••••••"
                    error={errors.password?.message}
                    {...register("password")}
                />

                <Button type="submit" size="xl" className="w-full" disabled={isSubmitting}>
                    {isSubmitting && <LoaderCircle className="animate-spin" />}
                    {isSubmitting ? "Signing in..." : "Sign in"}
                </Button>
            </form>
        </AuthLayout>
    );
}
