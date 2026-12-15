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

const BUYER_ORDERS_STORAGE_KEY = "tickitplug.buyerOrders.v1";

export function getBuyerOrders() {
  try {
    const saved = JSON.parse(localStorage.getItem(BUYER_ORDERS_STORAGE_KEY) || "[]");
    return Array.isArray(saved) ? saved.filter((entry) =>
      entry &&
      typeof entry === "object" &&
      typeof entry.orderId === "string" &&
      typeof entry.reservationToken === "string"
    ) : [];
  } catch (error) {
    console.error("Unable to read saved buyer orders.", error);
    return [];
  }
}

export function getBuyerOrder(orderId) {
  return getBuyerOrders().find((entry) => entry.orderId === orderId) || null;
}

export function saveBuyerOrder(order) {
  if (
    !order ||
    typeof order.orderId !== "string" ||
    typeof order.reservationToken !== "string"
  ) {
    return;
  }

  try {
    const orders = getBuyerOrders().filter((entry) => entry.orderId !== order.orderId);
    orders.unshift({
      orderId: order.orderId,
      reservationToken: order.reservationToken,
      listingId: typeof order.listingId === "string" ? order.listingId : "",
      event: typeof order.event === "string" ? order.event : "",
      tier: typeof order.tier === "string" ? order.tier : "",
      qty: Number.isFinite(Number(order.qty)) ? Number(order.qty) : 1,
      priceGHS: Number.isFinite(Number(order.priceGHS)) ? Number(order.priceGHS) : 0,
      seller: typeof order.seller === "string" ? order.seller : "",
      handover: typeof order.handover === "string" ? order.handover : "",
      location: typeof order.location === "string" ? order.location : "",
      stage: typeof order.stage === "string" ? order.stage : "waiting",
      updatedAt: Date.now()
    });
    localStorage.setItem(BUYER_ORDERS_STORAGE_KEY, JSON.stringify(orders.slice(0, 20)));
  } catch (error) {
    console.error("Unable to save the buyer order for re-entry.", error);
  }
}

export function removeBuyerOrder(orderId) {
  try {
    const orders = getBuyerOrders().filter((entry) => entry.orderId !== orderId);
    localStorage.setItem(BUYER_ORDERS_STORAGE_KEY, JSON.stringify(orders));
  } catch (error) {
    console.error("Unable to remove the completed buyer order.", error);
  }
}
