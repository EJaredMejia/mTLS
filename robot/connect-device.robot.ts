import { mqtt, iot } from "aws-iot-device-sdk-v2";
import { IOT_HOST, ORGANIZATION_NAME, SERIAL_NUMBER } from "./constants.robot";
import { join } from "node:path";

// --- CONFIGURATION ---
const HOST = IOT_HOST;
const CLIENT_ID = SERIAL_NUMBER; // Must match the CN in your certificate
const PRI_KEY = join(__dirname, "certs", `${SERIAL_NUMBER}.key`);
const CERT_CHAIN = join(__dirname, "certs", `${SERIAL_NUMBER}_chained.pem`); // Robot Cert + Your CA Cert
const ROOT_CA = join(__dirname, "certs", "amazon-root-ca-1.pem");

async function connect_with_retry() {
  const config =
    iot.AwsIotMqttConnectionConfigBuilder.new_mtls_builder_from_path(
      CERT_CHAIN,
      PRI_KEY,
    )
      .with_certificate_authority_from_path(undefined, ROOT_CA)
      .with_clean_session(false)
      .with_client_id(CLIENT_ID)
      .with_endpoint(HOST)
      .build();

  const client = new mqtt.MqttClient();
  const connection = client.new_connection(config);

  // Event listeners
  connection.on("connect", (return_code) => {
    console.log(`✅ Connected with return code: ${return_code}`);
  });

  connection.on("disconnect", () => {
    console.log("❌ Disconnected");
  });

  let connected = false;
  let attempt = 1;

  while (!connected) {
    try {
      console.log(`Connection attempt ${attempt}...`);
      await connection.connect();
      connected = true;
    } catch (error) {
      console.error(error);
      // console.error(`Connection failed: ${error}`);
      // JITP usually takes 1-3 seconds to provision the "Thing"
      const delay = Math.min(2000 * Math.pow(2, attempt), 30000);
      console.log(`Retrying in ${delay / 1000} seconds...`);
      await new Promise((resolve) => setTimeout(resolve, delay));
      attempt++;
    }
  }

  // Example: Publish to a topic
  // TODO: add policy to only publish with org id as a prefix

  const topicSuscribe = `robots/${CLIENT_ID}/orders`;
  const message = await connection.subscribe(
    topicSuscribe,
    mqtt.QoS.AtLeastOnce,
    (topic, payload) => {
      console.log("callback called");
      const decoder = new TextDecoder("utf-8");
      console.log(`Received message on ${topic}: ${decoder.decode(payload)}`);
    },
  );
  console.log({ message });
  console.log("listening to topic: ", topicSuscribe);

  const topic = `robots/${CLIENT_ID}/telemetry`;
  const msg = { timestamp: Date.now(), status: "operational" };
  try {
    const res = await connection.publish(
      "robots/ROBOT-SERIAL-2/telemetry",
      JSON.stringify({ message: "this should failed" }),
      mqtt.QoS.AtMostOnce,
    );
    console.log(res);
  } catch (error) {
    console.log(
      "failed cause policy only allows connection to the same client id",
    );
    console.error(error);
  }

  await connection.publish(topic, JSON.stringify(msg), mqtt.QoS.AtLeastOnce);

  console.log(`Published to ${topic}`);

  setInterval(() => {
    // This keeps the event loop active without hogging the CPU
    // and allows the MQTT callbacks to actually fire.
  }, 1000);
}

connect_with_retry();
