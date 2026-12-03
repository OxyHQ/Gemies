// Match Expo Router's module loading mode on this platform.
export const fixtureContext = require.context('./routes', true, /\.tsx$/, 'lazy');
