const AUTH_STORAGE_PREFIXES = [
  "__convexAuthJWT",
  "__convexAuthRefreshToken",
  "__convexAuthServerStateFetchTime",
];

function clearConvexAuthStorage() {
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && AUTH_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix))) {
        keys.push(key);
      }
    }
    for (const key of keys) window.localStorage.removeItem(key);
  } catch {
    // Private browsing or blocked storage.
  }
}

export async function signOutAccount(loginPath: string) {
  // Clear the cookies and cached Convex Auth tokens before navigating so the protected page
  // does not rerender or resurrect the old JWT on the login screen.
  const response = await fetch("/api/auth", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "auth:signOut", args: {} }),
  });
  if (!response.ok) throw new Error("Sign-out failed");
  clearConvexAuthStorage();
  window.location.replace(loginPath);
}
