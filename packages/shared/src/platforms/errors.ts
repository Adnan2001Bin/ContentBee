/* Errors and markers every adapter shares (plugin-contract.md). */

/** The code the app sends to `completeConnect` when the platform's login page came back refused (the platform's own
 *  error, e.g. `error=access_denied`, never reaches the adapter as a code). */
export const OAUTH_DENIED_CODE = "denied";

/** The owner refused access on the platform's login page (the engine answers `permission_denied`). */
export class PermissionDeniedError extends Error {
  constructor(platform: string) {
    super(`${platform}: access was not allowed.`);
    this.name = "PermissionDeniedError";
  }
}

/** The host of the simulated login page (the mock adapter). The app shows an in-dialog "Allow" step for it instead of
 *  leaving for the platform's own page. */
export const SIMULATED_LOGIN_HOST = "oauth.mock.example";
export const isSimulatedLogin = (redirectUrl: string) => {
  try {
    return new URL(redirectUrl).host === SIMULATED_LOGIN_HOST;
  } catch {
    return true;
  }
};
