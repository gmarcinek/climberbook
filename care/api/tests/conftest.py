import os

# Tests never touch the developer database; parity runs point at a care_parity* copy.
os.environ.setdefault("CARE_ENV", "test")
os.environ["CARE_AUTH_MODE"] = "dev"
os.environ.pop("CARE_DEV_USER_ID", None)
if os.environ.get("PARITY_DB"):
    os.environ["POSTGRES_DB"] = os.environ["PARITY_DB"]
os.environ.setdefault("POSTGRES_PASSWORD", "CbLocal2026!")
