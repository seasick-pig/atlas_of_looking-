// Handle dashboard recovery before the site client can persist the session.
const fragment = new URLSearchParams(location.hash.slice(1));
if (
  fragment.get("type") === "recovery" ||
  fragment.get("error_code") === "otp_expired"
) {
  location.replace(
    (import.meta.env.DEV ? "/consent.html" : "/consent") + location.hash,
  );
} else void import("./main");
