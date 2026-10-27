import { deploymentConfig } from './runtime-config';

export const environment = {
  production: false,
  phase3Licensing: false,
  // The development proxy keeps local sessions away from deployed services.
  // Production builds use environment.prod.ts; public/config.js can still
  // point a build at other hosts.
  ...deploymentConfig({
    apiUrl: '/api',
    frontendUrl: 'http://localhost:4200',
    socketUrl: ''
  })
};
