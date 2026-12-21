type ApiResponse<T> = { data: T };

async function request<T>(method: string, path: string, body?: unknown): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  let payload: BodyInit | undefined;
  if (body !== undefined) {
    if (body instanceof FormData) payload = body;
    else { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  }
  const response = await fetch(path, { method, headers, body: payload, credentials: 'include' });
  const contentType = response.headers.get('content-type') || '';
  const data: any = contentType.includes('application/json') ? await response.json() : await response.text();
  if (!response.ok) {
    const message = typeof data?.error === 'string' ? data.error : typeof data?.message === 'string' ? data.message : 'Request failed (' + response.status + ').';
    throw new Error(message);
  }
  return { data: data as T };
}

export const api = {
  get: <T = any>(path: string) => request<T>('GET', path),
  post: <T = any>(path: string, body?: unknown) => request<T>('POST', path, body),
  put: <T = any>(path: string, body?: unknown) => request<T>('PUT', path, body),
  delete: <T = any>(path: string) => request<T>('DELETE', path),
};

export const auth = {
  async getUser(): Promise<{ userId: string; email?: string; name?: string; emailVerified?: boolean } | null> {
    try {
      const response = await api.get<{ user: { id: string; email: string; displayName: string; emailVerified?: boolean } }>('/api/auth/me');
      const user = response.data.user;
      return user ? { userId: user.id, email: user.email, name: user.displayName, emailVerified: Boolean(user.emailVerified) } : null;
    } catch (error) {
      if (error instanceof Error && /sign in|session|unauthorized/i.test(error.message)) return null;
      throw error;
    }
  },
  async signInWithRedirect() {
    window.dispatchEvent(new Event('ce:open-auth'));
  },
  async signOut() {
    await api.post('/api/auth/logout');
  },
};

export const invitesClient = {
  getPendingCode(): string {
    try {
      const url = new URL(window.location.href);
      const fromUrl = url.searchParams.get('invite') || '';
      if (fromUrl) { localStorage.setItem('ce-pending-invite', fromUrl); return fromUrl; }
      return localStorage.getItem('ce-pending-invite') || '';
    } catch { return ''; }
  },
  clearPendingCode() {
    try { localStorage.removeItem('ce-pending-invite'); } catch { /* Storage may be unavailable. */ }
  },
};
