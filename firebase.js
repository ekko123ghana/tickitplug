import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where
} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyBhhbKZhhvcX6Zd6CGGYv88Y6pkNu1bCVQ",
  authDomain: "tickitplug.firebaseapp.com",
  projectId: "tickitplug",
  storageBucket: "tickitplug.firebasestorage.app",
  messagingSenderId: "1007921785249",
  appId: "1:1007921785249:web:bfd9197de997934e8b03e0"
};

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);

export {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where
};

export function createOrderDocumentId() {
  if (!globalThis.crypto || typeof globalThis.crypto.randomUUID !== "function") {
    throw new Error("Secure browser support is required to create an order.");
  }
  return `order_${globalThis.crypto.randomUUID()}`;
}
