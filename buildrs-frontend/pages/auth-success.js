import { useEffect } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import useAuthStore from '../store/authStore';
import { authApi } from '../lib/api';

export default function AuthSuccess() {
  const router = useRouter();
  const setAuth = useAuthStore((s) => s.setAuth);
  const token = useAuthStore((s) => s.token);

  useEffect(() => {
    const handleAuthSuccess = async () => {
      if (token) {
        try {
          await authApi.getMe();
          router.replace('/dashboard');
        } catch {
          router.replace('/sign_in');
        }
        return;
      }

      const hash = window.location.hash;
      const params = new URLSearchParams(hash.substring(1));
      const urlToken = params.get('token');

      if (!urlToken) {
        router.replace('/sign_in');
        return;
      }

      // Consume the fragment immediately: tokens must not linger in history.
      try {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      } catch {}

      localStorage.setItem('authToken', urlToken);

      try {
        const res = await authApi.getMe();
        if (res.user) {
          setAuth(urlToken, res.user);
          router.replace('/dashboard');
        } else {
          localStorage.removeItem('authToken');
          router.replace('/sign_in');
        }
      } catch {
        localStorage.removeItem('authToken');
        router.replace('/sign_in');
      }
    };

    handleAuthSuccess();
  }, [router, setAuth, token]);

  return (
    <>
      <Head>
        <title>Authentication Successful - BuildrsHQ</title>
        <link rel="icon" href="/buildrs.png" />
      </Head>

      <div className="min-h-screen bg-[#0f131c] text-white flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-[#121821] rounded-2xl border border-[#ffffff10] p-8 text-center">
          <div className="w-16 h-16 bg-green-500 rounded-full mx-auto mb-6 flex items-center justify-center">
            <svg className="w-8 h-8 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7" /></svg>
          </div>
          <h1 className="text-3xl font-bold mb-4">Authentication Successful</h1>
          <p className="text-[#a9b7c4] mb-8">Completing authentication...</p>
          <div className="w-8 h-8 border-4 border-white border-t-transparent rounded-full mx-auto" style={{ animation: 'spin 1s linear infinite' }} />
        </div>
      </div>
    </>
  );
}
