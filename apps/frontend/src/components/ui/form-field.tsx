import { useId, useState, type ComponentProps } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Input } from "./input";
import { Label } from "./label";

type FormFieldProps = ComponentProps<"input"> & {
    label: string;
    error?: string;
    hint?: string;
};

/** Labelled input with an error message wired up for screen readers. */
function FormField({ label, error, hint, type, id, ...props }: FormFieldProps) {
    const generatedId = useId();
    const inputId = id ?? generatedId;
    const messageId = `${inputId}-message`;
    const [showPassword, setShowPassword] = useState(false);
    const isPassword = type === "password";

    return (
        <div className="space-y-2">
            <Label htmlFor={inputId}>{label}</Label>
            <div className="relative">
                <Input
                    id={inputId}
                    type={isPassword && showPassword ? "text" : type}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error || hint ? messageId : undefined}
                    className={isPassword ? "pr-10" : undefined}
                    {...props}
                />
                {isPassword && (
                    <button
                        type="button"
                        onClick={() => setShowPassword((value) => !value)}
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground hover:text-foreground"
                    >
                        {showPassword ? (
                            <EyeOff className="size-4" />
                        ) : (
                            <Eye className="size-4" />
                        )}
                    </button>
                )}
            </div>
            {error ? (
                <p id={messageId} className="text-xs font-medium text-destructive">
                    {error}
                </p>
            ) : hint ? (
                <p id={messageId} className="text-xs text-muted-foreground">
                    {hint}
                </p>
            ) : null}
        </div>
    );
}

export { FormField };
