'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { loginSchema, type LoginInput } from '@bookeasy/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { Field } from '@/components/field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth';
import { showServerError } from '@/lib/forms';

export default function LoginPage() {
  const { state, login } = useAuth();
  const router = useRouter();
  const form = useForm<LoginInput>({ resolver: zodResolver(loginSchema) });
  const { errors, isSubmitting } = form.formState;

  useEffect(() => {
    if (state.status === 'authenticated') router.replace('/dashboard');
  }, [state.status, router]);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await login(values);
    } catch (error) {
      showServerError(error);
    }
  });

  // TEMP(test-accounts): one click logs in as a local test account (dev builds only).
  const quickLogin = async (email: string) => {
    try {
      await login({ email, password: '' });
    } catch (error) {
      showServerError(error);
    }
  };

  const fillDemo = () => {
    form.setValue('email', 'demo@bookeasy.app');
    form.setValue('password', 'demo-password');
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Log in</CardTitle>
        <CardDescription>Manage your bookings, services and staff.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <Alert>
          <AlertDescription>
            Just looking around?{' '}
            <button type="button" onClick={fillDemo} className="font-medium underline">
              Use the demo account
            </button>
          </AlertDescription>
        </Alert>
        {process.env.NODE_ENV === 'development' && (
          <div className="grid gap-2">
            <p className="text-muted-foreground text-xs">
              Test accounts (dev only, blank password)
            </p>
            <div className="grid grid-cols-3 gap-2">
              {['b1', 'b1_s1', 'b1_s2', 'b2', 'b2_s1', 'b2_s2'].map((email) => (
                <Button
                  key={email}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void quickLogin(email)}
                >
                  {email}
                </Button>
              ))}
            </div>
          </div>
        )}
        <form onSubmit={onSubmit} className="grid gap-4" noValidate>
          <Field label="Email" error={errors.email?.message}>
            {(p) => <Input {...p} type="email" autoComplete="email" {...form.register('email')} />}
          </Field>
          <Field label="Password" error={errors.password?.message}>
            {(p) => (
              <Input
                {...p}
                type="password"
                autoComplete="current-password"
                {...form.register('password')}
              />
            )}
          </Field>
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? 'Logging in…' : 'Log in'}
          </Button>
        </form>
        <p className="text-muted-foreground text-center text-sm">
          New to BookEasy?{' '}
          <Link href="/register" className="text-foreground font-medium underline">
            Create an account
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}
