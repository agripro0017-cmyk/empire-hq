import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

// Firebase web configuration is public client configuration. Firestore security
// is enforced by firestore.rules; never place Admin SDK credentials in this app.
const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "AIzaSyDm9jKquPbJRqicJm-acgqlBWwAqe0cRrs",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "empire-hq-1069f.firebaseapp.com",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "empire-hq-1069f",
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "empire-hq-1069f.firebasestorage.app",
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "1019829418862",
  appId: import.meta.env.VITE_FIREBASE_APP_ID || "1:1019829418862:web:d6c0eb8824f6669f159f7f",
};
export const firebaseConfigured = Object.values(config).every(v => v && !String(v).startsWith("YOUR_"));
const app = firebaseConfigured ? initializeApp(config) : null;
export const auth = app ? getAuth(app) : null;
export const db = app ? getFirestore(app) : null;
