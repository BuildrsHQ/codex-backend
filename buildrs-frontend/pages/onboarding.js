import { useEffect } from 'react';
import { useRouter } from 'next/router';

// Setup now lives on the dashboard. Keep this route so older links land there.
export default function OnboardingRedirect() {
  const router = useRouter();

  useEffect(() => {
    router.replace('/dashboard');
  }, [router]);

  return null;
}
