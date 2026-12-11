type ErrorResponse = { error?: { code?: string; message?: string } };

export class ApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { ...options, credentials: 'include' });
  } catch {
    throw new ApiError('Unable to connect. Please check your connection and try again.', 0);
  }
  if (!response.ok) {
    if (response.status === 401 && (path.startsWith('/mail/') || path.startsWith('/integrations/'))) {
      location.replace('/?signin=expired');
    }
    const body = await response.json().catch(() => ({})) as ErrorResponse;
    throw new ApiError(body.error?.message ?? 'Unable to complete the request. Please try again.', response.status);
  }
  return response.json() as Promise<T>;
}
