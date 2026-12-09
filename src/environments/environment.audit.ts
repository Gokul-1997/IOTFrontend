// Local UI fixtures only. This configuration is never used by production.
// Port 1 is an intentionally unavailable API fallback if a fixture is missing.
export const environment = {
  production: false,
  phase3Licensing: true,
  apiUrl: 'http://127.0.0.1:1/api',
  frontendUrl: 'http://127.0.0.1:4511',
  socketUrl: 'http://127.0.0.1:1'
};
