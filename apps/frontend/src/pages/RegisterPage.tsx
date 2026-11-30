import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { LoaderCircle } from "lucide-react";
import { loginUser, registerUser } from "@/api/auth.api";
import { useAuth } from "@/hooks/useAuth";
import { AuthLayout } from "@/components/layout/AuthLayout";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Alert } from "@/components/ui/alert";
import { getErrorMessage } from "@/lib/errors";

const registerSchema = z
    .object({
        name: z.string().trim().min(2, "Enter your name"),
        email: z.email("Enter a valid email address"),
        password: z.string().min(8, "Use at least 8 characters"),
        confirmPassword: z.string(),
    })
    .refine((values) => values.password === values.confirmPassword, {
        path: ["confirmPassword"],
        message: "Passwords don't match",
    });

type RegisterValues = z.infer<typeof registerSchema>;

export default function RegisterPage() {
    const { login } = useAuth();
    const navigate = useNavigate();
    const [serverError, setServerError] = useState("");

    const {
        register,
        handleSubmit,
        formState: { errors, isSubmitting },
    } = useForm<RegisterValues>({
        resolver: zodResolver(registerSchema),
        defaultValues: { name: "", email: "", password: "", confirmPassword: "" },
    });

    const onSubmit = async (values: RegisterValues) => {
        setServerError("");

        try {
            await registerUser(values.name, values.email, values.password);
        } catch (error) {
            setServerError(getErrorMessage(error, "Could not create your account."));
            return;
        }

        // Sign the new user straight in.
        try {
            const data = await loginUser(values.email, values.password);
            login(data.token, data.user);
            navigate("/dashboard", { replace: true });
        } catch {
            navigate("/login", { replace: true });
        }
    };

    return (
        <AuthLayout
            title="New account"
            description="You'll need a name, an email and a password. That's it."
            footer={
                <>
                    Already have an account?{" "}
                    <Link to="/login" className="font-medium text-foreground underline decoration-accent decoration-2 underline-offset-4 hover:decoration-foreground">
                        Sign in
                    </Link>
                </>
            }
        >
            <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-5">
                {serverError && <Alert variant="error">{serverError}</Alert>}

                <FormField
                    label="Name"
                    autoComplete="name"
                    placeholder="Jane Doe"
                    autoFocus
                    error={errors.name?.message}
                    {...register("name")}
                />
                <FormField
                    label="Email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    error={errors.email?.message}
                    {...register("email")}
                />
                <FormField
                    label="Password"
                    type="password"
                    autoComplete="new-password"
                    placeholder="••••••••"
                    hint="At least 8 characters."
                    error={errors.password?.message}
                    {...register("password")}
                />
                <FormField
                    label="Confirm password"
                    type="password"
                    autoComplete="new-password"
                    placeholder="••••••••"
                    error={errors.confirmPassword?.message}
                    {...register("confirmPassword")}
                />

                <Button type="submit" size="xl" className="w-full" disabled={isSubmitting}>
                    {isSubmitting && <LoaderCircle className="animate-spin" />}
                    {isSubmitting ? "Creating account..." : "Create account"}
                </Button>
            </form>
        </AuthLayout>
    );
}
