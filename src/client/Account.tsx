import React, { useState as state } from "react";
export default function Account({
  close,
  home,
  user,
  linkToken,
  showSignIn,
  demoIdentity,
  config,
  api,
  Dialog,
}) {
  const [mode, M] = state(linkToken ? "Set password" : "Sign in"),
    [msg, S] = state(
      showSignIn && !linkToken
        ? "Password saved. Sign in with your new password."
        : "",
    ),
    [preview, V] = state(""),
    [busy, B] = state(false);
  const setPassword = mode === "Set password",
    signingIn = mode === "Sign in";
  const profile = user && !setPassword;
  async function submit(e) {
    e.preventDefault();
    const { email, password, confirmPassword } = e.target.elements;
    B(true);
    S("");
    V("");
    try {
      if (setPassword) {
        if (password.value !== confirmPassword.value)
          throw Error("Passwords do not match.");
        await api("auth/password", {
          token: linkToken,
          password: password.value,
        });

        await api("auth/logout", {});
        location.replace("/#signin");
        return;
      }
      if (signingIn) {
        await api("auth/login", {
          email: email.value,
          password: password.value,
        });
        await home();

        close();
        return;
      }
      const r = await api("auth/request", {
        email: email.value,
        action: mode === "Register" ? "register" : "reset",
      });
      S(
        mode === "Register"
          ? "If this address is new, check your email to finish registering. Already registered? Sign in or reset your password."
          : "If this address is registered, check your email for a password reset link.",
      );
      V(r.preview || "");
    } catch (e) {
      S(e.message);
    } finally {
      B(false);
    }
  }
  async function switchTo(id) {
    B(true);
    try {
      await api("auth/logout", {});
      if (config.demo) localStorage.demo = id || "accounts";
      location.replace("/");
    } catch (e) {
      S(e.message);
      B(false);
    }
  }
  return (
    <Dialog
      close={() => {
        close();
      }}
    >
      <h2>{profile ? user.email : mode}</h2>
      {profile ? (
        <div className="stack">
          {demoIdentity ? (
            <>
              <p>Local demo • Payments are simulated.</p>
              <button
                disabled={busy}
                onClick={() =>
                  switchTo(
                    user.uid === "demo-admin" ? "demo-student" : "demo-admin",
                  )
                }
              >
                Switch to {user.uid === "demo-admin" ? "student" : "admin"}
              </button>
              <button
                className="outline"
                disabled={busy}
                onClick={() => switchTo(null)}
              >
                Try email sign-in
              </button>
            </>
          ) : (
            <button disabled={busy} onClick={() => switchTo(null)}>
              Sign out
            </button>
          )}
        </div>
      ) : (
        <form className="stack" key={mode} onSubmit={submit}>
          {mode === "Register" && (
            <p>
              Verify your email first. Your link will let you choose a password.
            </p>
          )}
          {!setPassword && (
            <label>
              Email
              <input type="email" autoComplete="email" name="email" required />
            </label>
          )}
          {(signingIn || setPassword) && (
            <label>
              {setPassword ? "New password (12–256 characters)" : "Password"}
              <input
                type="password"
                name="password"
                minLength={12}
                maxLength={256}
                autoComplete={setPassword ? "new-password" : "current-password"}
                required
              />
            </label>
          )}
          {setPassword && (
            <label>
              Confirm password
              <input
                type="password"
                name="confirmPassword"
                autoComplete="new-password"
                required
              />
            </label>
          )}
          <button disabled={busy}>
            {busy
              ? "Please wait…"
              : setPassword
                ? "Save password"
                : signingIn
                  ? mode
                  : mode === "Register"
                    ? "Send verification link"
                    : "Send reset link"}
          </button>
          {!config.emailEnabled && signingIn && (
            <p role="status">
              Registration and password resets are temporarily unavailable.
              Existing accounts can still sign in.
            </p>
          )}
          {["Sign in", "Register", "Reset password"]
            .filter(
              (x) => x !== mode && (config.emailEnabled || x === "Sign in"),
            )
            .map((x) => (
              <button
                key={x}
                type="button"
                disabled={busy}
                className="ghost"
                onClick={() => {
                  M(x);
                  S("");
                  V("");
                }}
              >
                {x === "Reset password" ? "Forgot password?" : x}
              </button>
            ))}
          {config.demo && (
            <button
              type="button"
              className="outline"
              onClick={() => switchTo("demo-student")}
            >
              Back to local demo
            </button>
          )}
        </form>
      )}
      {msg && <p role="status">{msg}</p>}
      {preview && <a href={preview}>Open demo email link</a>}
    </Dialog>
  );
}
