import { initializeApp } from 'firebase/app'
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check'
import { browserLocalPersistence, connectAuthEmulator, indexedDBLocalPersistence, initializeAuth } from 'firebase/auth'
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore'
import { app, useEmulators } from '../../lib/firebase'

/**
 * Sessão do cliente das quadras, separada da sessão da equipe: os dois podem estar logados no mesmo
 * navegador sem um derrubar o outro, e conta de cliente nunca chega perto das telas da equipe.
 */
const customerApp = initializeApp(app.options, 'quadras')

const siteKey = import.meta.env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY
if (!useEmulators && siteKey) initializeAppCheck(customerApp, { provider: new ReCaptchaEnterpriseProvider(siteKey), isTokenAutoRefreshEnabled: true })

export const cAuth = initializeAuth(customerApp, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] })
cAuth.languageCode = 'pt-BR'
export const cDb = getFirestore(customerApp)

if (useEmulators) {
  connectAuthEmulator(cAuth, 'http://127.0.0.1:9099', { disableWarnings: true })
  connectFirestoreEmulator(cDb, '127.0.0.1', 8080)
}

export async function callCourts<R = { ok: true }>(data: { action: string } & Record<string, unknown>): Promise<R> {
  const { getFunctions, connectFunctionsEmulator, httpsCallable } = await import('firebase/functions')
  const functions = getFunctions(customerApp, 'southamerica-east1')
  if (useEmulators && !(functions as unknown as { emulatorOrigin?: string }).emulatorOrigin) connectFunctionsEmulator(functions, '127.0.0.1', 5001)
  return (await httpsCallable(functions, 'courts')(data)).data as R
}

/** Armazenamento de arquivos com a sessão do cliente (comprovantes), carregado só quando precisa. */
export async function customerStorage() {
  const { getStorage, connectStorageEmulator } = await import('firebase/storage')
  const storage = getStorage(customerApp)
  if (useEmulators && !(storage as unknown as { _customUrlOrRegion?: string })._customUrlOrRegion) connectStorageEmulator(storage, '127.0.0.1', 9199)
  return storage
}

/** O celular vira o endereço interno da conta (o cliente não usa e-mail). */
export const phoneToEmail = (phone: string) => `${phone}@cliente.ma-beach.web.app`
