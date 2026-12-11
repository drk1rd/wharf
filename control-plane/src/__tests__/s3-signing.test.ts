import { test } from "node:test";
import assert from "node:assert/strict";
import { signRequest, type S3Config } from "../s3.js";

// AWS's own published Signature V4 example for S3 ("GET Object"), from
// https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html
// — if this matches, the signer is byte-for-byte what S3 expects.
test("signRequest reproduces AWS's published SigV4 GET Object example", () => {
  const cfg: S3Config = {
    bucket: "examplebucket",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    endpoint: "https://s3.amazonaws.com",
    region: "us-east-1",
    prefix: "",
    pathStyle: false,
  };
  const url = new URL("https://examplebucket.s3.amazonaws.com/test.txt");
  const emptyHash = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
  const headers = signRequest(cfg, "GET", url, emptyHash, new Date("2013-05-24T00:00:00Z"), { Range: "bytes=0-9" });
  assert.equal(
    headers.authorization,
    "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, " +
      "SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, " +
      "Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"
  );
});
