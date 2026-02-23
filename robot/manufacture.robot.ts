import forge from "node-forge";
import { join } from "node:path";
import { ORGANIZATION_NAME, SERIAL_NUMBER } from "./constants.robot";

// Note: In production, these should come from AWS Secrets Manager as strings
const CERTS_PATH = {
  key: join(__dirname, "..", "certs", "MyRootCA.key"),
  cert: join(__dirname, "..", "certs", "MyRootCA.pem"),
  amazonRootCA: join(__dirname, "..", "certs", "amazon-root-ca-1.pem"),
} as const;

async function manufactureRobot(serialNumber: string) {
  console.log(`Starting manufacture for ${serialNumber}...`);

  const { csrPem, keys } = createDeviceKey();
  const robotKeyPem = forge.pki.privateKeyToPem(keys.privateKey);

  // TODO this should occur in a lambda to rotate certficates
  const [{ chainedPem }, amazonRootCAPem] = await Promise.all([
    createDeviceCert(csrPem),
    Bun.file(CERTS_PATH.amazonRootCA).text(),
  ]);

  // Write files
  await Promise.all([
    Bun.write(
      join(__dirname, "certs", `${serialNumber}.key`),
      robotKeyPem.trim(),
    ),
    Bun.write(
      join(__dirname, "certs", `${serialNumber}_chained.pem`),
      chainedPem,
    ),
    Bun.write(
      join(__dirname, "certs", `amazon-root-ca-1.pem`),
      amazonRootCAPem,
    ),
  ]);

  console.log(`✅ Successfully manufactured files for ${serialNumber}`);
}

function createDeviceKey() {
  // --- DEVICE SIDE ---
  // 1. Generate new keys locally
  const keys = forge.pki.rsa.generateKeyPair(2048);

  // 2. Create the CSR (The "Stamp")
  const csr = forge.pki.createCertificationRequest();
  csr.publicKey = keys.publicKey;
  csr.setSubject([
    { name: "commonName", value: SERIAL_NUMBER },
    { name: "organizationName", value: ORGANIZATION_NAME },
  ]);
  csr.sign(keys.privateKey);

  const csrPem = forge.pki.certificationRequestToPem(csr);

  // ! The first time robot should be born with this certificates
  // ! this is for rotate certificates when it can already access the MQTT
  // 3. SEND csrPem to AWS IoT via MQTT Topic: `robots/renew/request`
  // 4. WAIT for response on: `robots/renew/response`
  return { csrPem, keys };
}

// ! This should be in a lambda to rotate certficates
async function createDeviceCert(csrPem: string) {
  const [key, cert] = await Promise.all([
    Bun.file(CERTS_PATH.key).text(),
    Bun.file(CERTS_PATH.cert).text(),
    Bun.file(CERTS_PATH.amazonRootCA).text(),
  ]);

  const caKey = forge.pki.privateKeyFromPem(key);
  const caCert = forge.pki.certificateFromPem(cert);

  // 2. Convert incoming CSR PEM back to object
  const csr = forge.pki.certificationRequestFromPem(csrPem);

  // 3. Create the Certificate
  const robotCert = forge.pki.createCertificate();
  robotCert.publicKey = csr.publicKey as Exclude<typeof csr.publicKey, null>;
  // Serial number must be hex
  robotCert.serialNumber = crypto.randomUUID().replace(/-/g, "");

  // Set SHORT validity (e.g., 24 hours)
  robotCert.validity.notBefore = new Date();
  robotCert.validity.notAfter = new Date();
  robotCert.validity.notAfter.setHours(
    robotCert.validity.notBefore.getHours() + 24,
  );

  robotCert.setSubject(csr.subject.attributes);
  robotCert.setIssuer(caCert.subject.attributes);

  // 4. Sign with CA Private Key
  robotCert.sign(caKey, forge.md.sha256.create());

  // 5. Create Chained PEM and PUBLISH back to Device via MQTT
  const chainedPem = `${forge.pki.certificateToPem(robotCert)}\n${cert.trim()}`;
  return { chainedPem };
}

manufactureRobot(SERIAL_NUMBER).catch(console.error);
