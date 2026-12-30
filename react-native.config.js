// Google's sign-in library for iPhone collects usage data. Without it the iPhone build has no Google code: see src/auth.ios.ts.
module.exports = { dependencies: { '@react-native-google-signin/google-signin': { platforms: { ios: null } } } };
