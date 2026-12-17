"""Compatibility entry point used by the CBAM refresh workflow."""
from update_cbam_dashboard import main

if __name__ == "__main__":
    try:
        from update_uk_cbam import refresh
        refresh()
    except Exception as error:
        print("::warning::UK data unavailable", type(error).__name__)
    raise SystemExit(main())
