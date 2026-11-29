import expo.modules.structuredheaders.Dictionary;
import expo.modules.structuredheaders.ListElement;
import expo.modules.structuredheaders.Parser;
import expo.modules.structuredheaders.StringItem;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.Signature;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.Base64;
import java.util.List;
import java.util.Map;

/**
 * The phone's own signature check, run on a computer: expo-updates 58 on Android,
 *   codesigning/CertificateChain.kt          (one embedded certificate, no chain from the server)
 *   codesigning/CodeSigningConfiguration.kt  (validateSignature with includeManifestResponseCertificateChain = false)
 *   codesigning/SignatureHeaderInfo.kt       (header parsed with expo-structured-headers' Parser, compiled from node_modules)
 * translated from Kotlin line by line, on the same Java security classes Android uses.
 *
 *   java ClientCheck <certificate.pem> <manifest.txt> <expo-signature header> <keyid from codeSigningMetadata>
 * Prints VALID and exits 0, or prints the reason and exits 1 (the phone then refuses the update).
 */
public class ClientCheck {
  private static final String CODE_SIGNING_OID = "1.3.6.1.5.5.7.3.3";

  public static void main(String[] args) throws Exception {
    String certificate = Files.readString(Path.of(args[0]), StandardCharsets.UTF_8);
    byte[] body = Files.readString(Path.of(args[1]), StandardCharsets.UTF_8).getBytes(StandardCharsets.UTF_8);
    String header = args[2];
    String configuredKeyId = args[3];
    try {
      // SignatureHeaderInfo.parseSignatureHeader
      Dictionary map = new Parser(header).parseDictionary();
      Map<String, ListElement<? extends Object>> fields = map.get();
      ListElement<? extends Object> sig = fields.get("sig");
      ListElement<? extends Object> keyId = fields.get("keyid");
      if (!(sig instanceof StringItem)) throw new Exception("Structured field sig not found in expo-signature header");
      String keyIdValue = keyId instanceof StringItem ? ((StringItem) keyId).get() : "root";
      // CodeSigningConfiguration.validateSignatureInternal, embedded certificate only
      if (!keyIdValue.equals(configuredKeyId)) throw new Exception("Key with keyid=" + keyIdValue + " from signature not found in client configuration");
      X509Certificate cert = codeSigningCertificate(List.of(certificate));
      Signature verifier = Signature.getInstance("SHA256withRSA");
      verifier.initVerify(cert.getPublicKey());
      verifier.update(body);
      // android.util.Base64.decode(..., DEFAULT) accepts line breaks: the MIME decoder does too.
      boolean valid = verifier.verify(Base64.getMimeDecoder().decode(((StringItem) sig).get()));
      if (!valid) {
        System.out.println("INVALID: Incorrect signature");
        System.exit(1);
      }
      System.out.println("VALID");
    } catch (Exception e) {
      System.out.println("INVALID: " + e.getMessage());
      System.exit(1);
    }
  }

  // CertificateChain.codeSigningCertificate
  static X509Certificate codeSigningCertificate(List<String> certificateStrings) throws Exception {
    if (certificateStrings.isEmpty()) throw new CertificateException("No code signing certificates provided");
    X509Certificate leaf = constructCertificate(certificateStrings.get(0));
    // validateChain() for a chain of one: the certificate must be self-signed
    if (!leaf.getIssuerX500Principal().equals(leaf.getSubjectX500Principal())) throw new CertificateException("Root certificate not self-signed");
    leaf.verify(leaf.getPublicKey());
    if (!isCodeSigningCertificate(leaf)) {
      throw new CertificateException("First certificate in chain is not a code signing certificate. Must have X509v3 Key Usage: Digital Signature and X509v3 Extended Key Usage: Code Signing");
    }
    return leaf;
  }

  static X509Certificate constructCertificate(String certificateString) throws Exception {
    X509Certificate cert = (X509Certificate) CertificateFactory.getInstance("X.509")
        .generateCertificate(new ByteArrayInputStream(certificateString.getBytes(StandardCharsets.UTF_8)));
    cert.checkValidity();
    return cert;
  }

  static boolean isCodeSigningCertificate(X509Certificate cert) throws Exception {
    boolean[] keyUsage = cert.getKeyUsage();
    List<String> extendedKeyUsage = cert.getExtendedKeyUsage();
    return keyUsage != null && keyUsage.length > 0 && keyUsage[0] && extendedKeyUsage != null && extendedKeyUsage.contains(CODE_SIGNING_OID);
  }
}
