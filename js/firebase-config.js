/**
 * Firebase Web App config for เย๋ร์Pay (project: yerpay-78c9e, Spark free plan).
 */
export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyBBX0ErEolGKijbo31US1DXkU6PsYwIK0Y",
  authDomain: "yerpay-78c9e.firebaseapp.com",
  projectId: "yerpay-78c9e",
  storageBucket: "yerpay-78c9e.firebasestorage.app",
  messagingSenderId: "269801167274",
  appId: "1:269801167274:web:695e9e9d325d5e9358f3d3",
};

export function isCloudConfigured() {
  return Boolean(FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.projectId);
}
