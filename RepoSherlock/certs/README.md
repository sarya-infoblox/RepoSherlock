# certs/

`ca-bundle.pem` is **not committed** — it is generated locally and is specific
to the network you build on.

It is only needed behind a TLS-inspecting proxy, where outbound HTTPS is
re-signed by an internal root CA that certifi does not trust. Symptom:

```
CERTIFICATE_VERIFY_FAILED: unable to get local issuer certificate
```

On gRPC the failure is worse — the handshake is retried forever and the call
never returns.

## Generate it (macOS)

```bash
./certs/refresh.sh
```

That concatenates certifi's roots with the macOS keychain roots (including any
corporate root your machine trusts) into `certs/ca-bundle.pem`.

`app/tls.py` picks the file up automatically at runtime and no-ops when it is
absent, so on a normal network you can ignore all of this.
