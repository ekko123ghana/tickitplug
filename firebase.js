import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js";
import {
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-auth.js";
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

export const BACKEND_URL = String(globalThis.BACKEND_URL || "https://tickitplug.onrender.com").replace(/\/+$/, "");

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const auth = getAuth(app);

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

export async function signUpWithEmail(email, password, displayName) {
  const credential = await createUserWithEmailAndPassword(auth, email, password);
  await syncUserProfile(credential.user, displayName);
  await sendEmailVerification(credential.user);
  return credential.user;
}

export async function signInWithEmail(email, password) {
  const credential = await signInWithEmailAndPassword(auth, email, password);
  await syncUserProfile(credential.user);
  return credential.user;
}

export async function sendVerificationEmail() {
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error("Sign in with an email account before requesting verification.");
  }
  await sendEmailVerification(user);
  await syncUserProfile(user);
  return user;
}

export async function refreshUserProfile(user = auth.currentUser) {
  if (!user) {
    throw new Error("Sign in before refreshing your verification status.");
  }
  await user.reload();
  await user.getIdToken(true);
  await syncUserProfile(user);
  return user;
}

export function signOutUser() {
  return signOut(auth);
}

export function listenToAuthState(callback) {
  return onAuthStateChanged(auth, callback);
}

export function getCurrentUser() {
  return auth.currentUser;
}

async function syncUserProfile(user, displayName) {
  const profileRef = doc(db, "users", user.uid);
  const existingProfile = await getDoc(profileRef);
  const existing = existingProfile.exists() ? existingProfile.data() : {};
  const safeName = typeof displayName === "string" && displayName.trim()
    ? displayName.trim()
    : (typeof user.displayName === "string" && user.displayName.trim()
      ? user.displayName.trim()
      : user.email?.split("@")[0] || "TickitPlug User");

  await setDoc(profileRef, {
    uid: user.uid,
    displayName: safeName,
    emailVerified: Boolean(user.emailVerified),
    completedSales: Number.isFinite(Number(existing.completedSales))
      ? Number(existing.completedSales)
      : 0,
    completedBuys: Number.isFinite(Number(existing.completedBuys))
      ? Number(existing.completedBuys)
      : 0,
    ratingAvg: Number.isFinite(Number(existing.ratingAvg))
      ? Number(existing.ratingAvg)
      : 0,
    ratingCount: Number.isFinite(Number(existing.ratingCount))
      ? Number(existing.ratingCount)
      : 0,
    updatedAt: Date.now()
  }, { merge: true });
}

export function mountAccountControls(containerId) {
  const container = document.getElementById(containerId);
  if (!container) return null;

  if (!document.getElementById("tickitplug-account-styles")) {
    const style = document.createElement("style");
    style.id = "tickitplug-account-styles";
    style.textContent = `
      .account-controls { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px; }
      .account-status { max-width: 190px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-muted); font-size: .78rem; font-weight: 700; }
      .account-button { padding: 8px 13px; border: 1px solid var(--border); border-radius: 999px; background: var(--surface); color: var(--text-main); font: inherit; font-size: .82rem; font-weight: 700; cursor: pointer; white-space: nowrap; }
      .account-button:hover { border-color: var(--primary); color: var(--primary-hover); }
      .account-button:disabled { opacity: .65; cursor: default; }
      .account-feedback { min-height: 0; margin-top: 5px; color: var(--success-text, #047857); font-size: .78rem; font-weight: 600; }
      .account-feedback.error { color: #b91c1c; }
      .account-modal-backdrop { position: fixed; inset: 0; z-index: 300; display: none; align-items: center; justify-content: center; padding: 16px; background: rgba(15,23,42,.55); }
      .account-modal-backdrop.open { display: flex; }
      .account-modal { width: min(430px, 100%); border-radius: 16px; background: var(--surface); box-shadow: 0 20px 50px rgba(15,23,42,.25); overflow: hidden; }
      .account-modal-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 18px 20px; border-bottom: 1px solid var(--border); }
      .account-modal-header h2 { font-size: 1.15rem; }
      .account-modal-header p { margin-top: 2px; color: var(--text-muted); font-size: .82rem; }
      .account-modal-close { border: 0; background: var(--bg); border-radius: 50%; width: 32px; height: 32px; cursor: pointer; font-size: 1.1rem; }
      .account-modal-body { padding: 20px; }
      .account-tabs { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 16px; }
      .account-tab { padding: 9px 5px; border: 1px solid var(--border); border-radius: 10px; background: var(--bg); font: inherit; font-size: .8rem; font-weight: 700; cursor: pointer; }
      .account-tab.active { border-color: var(--primary); background: var(--primary-soft); color: var(--primary-hover); }
      .account-field { display: block; margin-bottom: 12px; font-size: .84rem; font-weight: 700; }
      .account-field input { width: 100%; margin-top: 5px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px; font: inherit; }
      .account-field input:focus { outline: none; border-color: var(--primary); box-shadow: 0 0 0 3px rgba(0,163,255,.15); }
      .account-error { min-height: 20px; margin-bottom: 10px; color: #b91c1c; font-size: .82rem; font-weight: 600; }
      .account-submit { width: 100%; padding: 11px 16px; border: 0; border-radius: 10px; background: var(--primary); color: #fff; font: inherit; font-weight: 800; cursor: pointer; }
      .account-submit:disabled { opacity: .6; cursor: wait; }
      .account-name-field[hidden] { display: none; }
      @media (max-width: 520px) { .account-status { display: none; } }
    `;
    document.head.appendChild(style);
  }

  container.innerHTML = `
    <div class="account-controls">
      <span class="account-status">Browsing as guest</span>
      <button type="button" class="account-button account-signin">Sign In</button>
      <button type="button" class="account-button account-signout" hidden>Sign Out</button>
    </div>
    <p class="account-feedback" role="status" aria-live="polite"></p>
    <div class="account-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="accountModalTitle">
      <div class="account-modal">
        <div class="account-modal-header">
          <div><h2 id="accountModalTitle">Sign in to TickitPlug</h2><p id="accountModalDescription">Use your email and password to continue.</p></div>
          <button type="button" class="account-modal-close" aria-label="Close">&times;</button>
        </div>
        <div class="account-modal-body">
          <div class="account-tabs">
            <button type="button" class="account-tab active" data-mode="signin">Sign In</button>
            <button type="button" class="account-tab" data-mode="signup">Create Account</button>
          </div>
          <form class="account-form">
            <label class="account-field account-name-field" hidden>Display name<input name="displayName" autocomplete="name" /></label>
            <label class="account-field">Email<input name="email" type="email" autocomplete="email" required /></label>
            <label class="account-field">Password<input name="password" type="password" autocomplete="current-password" minlength="6" required /></label>
            <div class="account-error" role="alert"></div>
            <button type="submit" class="account-submit">Sign In</button>
          </form>
        </div>
      </div>
    </div>
  `;

  const backdrop = container.querySelector(".account-modal-backdrop");
  const status = container.querySelector(".account-status");
  const signInButton = container.querySelector(".account-signin");
  const signOutButton = container.querySelector(".account-signout");
  const feedback = container.querySelector(".account-feedback");
  const closeButton = container.querySelector(".account-modal-close");
  const tabs = container.querySelectorAll(".account-tab");
  const form = container.querySelector(".account-form");
  const nameField = container.querySelector(".account-name-field");
  const passwordInput = form.elements.password;
  const errorEl = container.querySelector(".account-error");
  const submitButton = container.querySelector(".account-submit");
  const modalTitle = container.querySelector("#accountModalTitle");
  const modalDescription = container.querySelector("#accountModalDescription");
  let mode = "signin";
  let authenticatedCallback = null;
  let verificationRefreshPromise = null;
  let verificationRefreshUid = "";

  function showFeedback(message, isError = false) {
    feedback.textContent = message;
    feedback.classList.toggle("error", isError);
  }

  function renderAuthUser(user) {
    const signedIn = Boolean(user);
    status.textContent = signedIn
      ? (user.displayName || user.email || "Signed in")
      : "Browsing as guest";
    signInButton.hidden = signedIn;
    signOutButton.hidden = !signedIn;
  }

  async function refreshAccountStatus(user, announceVerification = false) {
    if (!user) return null;
    if (verificationRefreshPromise && verificationRefreshUid === user.uid) {
      return verificationRefreshPromise;
    }

    const refreshPromise = (async () => {
      try {
        const wasVerified = Boolean(user.emailVerified);
        const refreshedUser = await refreshUserProfile(user);
        if (getCurrentUser()?.uid !== refreshedUser.uid) return refreshedUser;
        renderAuthUser(refreshedUser);
        if (announceVerification && !wasVerified && refreshedUser.emailVerified) {
          showFeedback("Your email address is verified.");
        }
        return refreshedUser;
      } catch (error) {
        console.error("Unable to refresh account verification status.", error);
        showFeedback("Account verification status could not be refreshed. Please try again.", true);
        return null;
      } finally {
        if (verificationRefreshUid === user.uid) {
          verificationRefreshPromise = null;
          verificationRefreshUid = "";
        }
      }
    })();

    verificationRefreshPromise = refreshPromise;
    verificationRefreshUid = user.uid;
    return verificationRefreshPromise;
  }

  async function refreshUnverifiedAccount() {
    const user = getCurrentUser();
    if (!user || user.emailVerified) return;
    await refreshAccountStatus(user, true);
  }

  function selectMode(nextMode) {
    mode = nextMode;
    tabs.forEach((tab) => tab.classList.toggle("active", tab.dataset.mode === mode));
    nameField.hidden = mode !== "signup";
    passwordInput.autocomplete = mode === "signup" ? "new-password" : "current-password";
    submitButton.textContent = mode === "signup" ? "Create Account" : "Sign In";
    modalTitle.textContent = mode === "signup"
      ? "Create a TickitPlug account"
      : "Sign in to TickitPlug";
    modalDescription.textContent = "Use your email and password to continue.";
    errorEl.textContent = "";
  }

  function runAuthenticatedCallback() {
    if (!authenticatedCallback) return;
    const callback = authenticatedCallback;
    authenticatedCallback = null;
    callback(getCurrentUser());
  }

  function closeModal() {
    backdrop.classList.remove("open");
    errorEl.textContent = "";
  }

  function openModal() {
    selectMode("signin");
    backdrop.classList.add("open");
    form.elements.email.focus();
  }

  signInButton.addEventListener("click", openModal);
  closeButton.addEventListener("click", closeModal);
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) closeModal();
  });
  tabs.forEach((tab) => tab.addEventListener("click", () => {
    selectMode(tab.dataset.mode);
  }));

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submitButton.disabled = true;
    errorEl.textContent = "";
    try {
      let verificationEmailSent = false;
      if (mode === "signup") {
        await signUpWithEmail(
          form.elements.email.value.trim(),
          form.elements.password.value,
          form.elements.displayName.value.trim()
        );
        verificationEmailSent = true;
      } else {
        await signInWithEmail(form.elements.email.value.trim(), form.elements.password.value);
      }
      form.reset();
      closeModal();
      if (verificationEmailSent) {
        showFeedback("Verification email sent. Open its link before publishing or buying tickets.");
      }
      runAuthenticatedCallback();
    } catch (error) {
      errorEl.textContent = error?.message || "Authentication failed. Please try again.";
    } finally {
      submitButton.disabled = false;
    }
  });
  
  signOutButton.addEventListener("click", async () => {
    try {
      await signOutUser();
    } catch (error) {
      console.error("Unable to sign out.", error);
    }
  });

  const unsubscribeAuth = listenToAuthState(async (user) => {
    renderAuthUser(user);
    if (!user) {
      showFeedback("");
      return;
    }
    const refreshedUser = await refreshAccountStatus(user, true);
    if (refreshedUser && getCurrentUser()?.uid === refreshedUser.uid) {
      renderAuthUser(refreshedUser);
    }
  });
  const handleVisibilityChange = () => {
    if (document.visibilityState === "visible") void refreshUnverifiedAccount();
  };
  const handleWindowFocus = () => {
    void refreshUnverifiedAccount();
  };
  document.addEventListener("visibilitychange", handleVisibilityChange);
  window.addEventListener("focus", handleWindowFocus);

  async function requireVerifiedEmail(user = getCurrentUser()) {
    if (!user) {
      showFeedback("Sign in before continuing.", true);
      return false;
    }
    const refreshedUser = await refreshAccountStatus(user);
    if (!refreshedUser) return false;
    if (getCurrentUser()?.uid !== refreshedUser.uid) {
      showFeedback("Your sign-in changed. Please sign in again before continuing.", true);
      return false;
    }
    if (!refreshedUser.emailVerified) {
      showFeedback("Verify your email using the link sent to your inbox before continuing.", true);
      return false;
    }
    showFeedback("");
    return true;
  }

  function unsubscribe() {
    unsubscribeAuth();
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    window.removeEventListener("focus", handleWindowFocus);
  }

  return {
    open: openModal,
    onAuthenticated(callback) {
      authenticatedCallback = typeof callback === "function" ? callback : null;
    },
    getUser: getCurrentUser,
    requireVerifiedEmail,
    unsubscribe
  };
}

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

export function isOrderActive(order, now = Date.now()) {
  if (!order || typeof order !== "object") return false;
  if (order.stage === "confirmed" || order.stage === "paid") return true;
  if (order.stage === "waiting") {
    if (typeof order.expiresAt === "number" && Number.isFinite(order.expiresAt)) {
      return order.expiresAt > now;
    }
    return Number.isInteger(order.remainingSeconds) && order.remainingSeconds > 0;
  }
  return false;
}

export function resolveOrderAccess(
  order,
  reservationToken,
  user = auth.currentUser,
  now = Date.now()
) {
  if (!order || typeof order !== "object") {
    return { allowed: false, reason: user ? "unavailable" : "unauthenticated" };
  }

  if (order.buyerUid && user && order.buyerUid !== user.uid) {
    return { allowed: false, reason: "wrong_account" };
  }

  const hasValidToken = Boolean(
    typeof reservationToken === "string" &&
    reservationToken.length > 0 &&
    order.reservationToken === reservationToken
  );
  if (hasValidToken) {
    return { allowed: true, mode: "token", reservationToken };
  }

  if (!user) {
    return { allowed: false, reason: "unauthenticated" };
  }

  if (order.buyerUid === user.uid && isOrderActive(order, now)) {
    return {
      allowed: true,
      mode: "account",
      reservationToken: typeof order.reservationToken === "string" ? order.reservationToken : ""
    };
  }

  if (order.buyerUid !== user.uid) {
    return { allowed: false, reason: "wrong_account" };
  }

  return { allowed: false, reason: "inactive" };
}
