import { initializeApp } from 'firebase/app';
import { getAuth, onAuthStateChanged, connectAuthEmulator, signInAnonymously, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { getDatabase, ref, get, set, update, remove, onValue, onDisconnect, runTransaction, serverTimestamp, connectDatabaseEmulator, goOffline, goOnline } from 'firebase/database';
import QRCode from 'qrcode';
window.HFFirebase = { initializeApp, getAuth, onAuthStateChanged, connectAuthEmulator, signInAnonymously, signInWithEmailAndPassword, signOut, getDatabase, ref, get, set, update, remove, onValue, onDisconnect, runTransaction, serverTimestamp, connectDatabaseEmulator, goOffline, goOnline, QRCode };

