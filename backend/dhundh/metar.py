"""Raw METAR visibility and weather parser (standard library only).

Reads visibility in metres from the current-report section of a raw METAR:
9999 and CAVOK mean 10 km or more (at_least True). Variable wind (280V340),
runway ranges (R28/0600) and later trends (BECMG, TEMPO, RMK) are never read
as visibility. Weather words come only from FG, BR, HZ and FU (with prefixes).
"""

from __future__ import annotations

import math
import re

_WIND_RE = re.compile(r"^(?:\d{3}|VRB)\d{2,3}(?:G\d{2,3})?(?:KT|MPS)$")
_VAR_WIND_RE = re.compile(r"^\d{3}V\d{3}$")
_VIS_RE = re.compile(r"^(\d{4})(?:N|NE|E|SE|S|SW|W|NW)?$")
_WEATHER_RE = re.compile(r"^[-+]?(?:VC)?(?:MI|PR|BC|DR|BL|SH|TS|FZ)?(FG|BR|HZ|FU)$")
_WEATHER_WORDS = {"FG": "fog", "BR": "mist", "HZ": "haze", "FU": "smoke"}
_STOP_WORDS = {"BECMG", "TEMPO", "RMK"}


def parse_metar_raw(raw):
    """Return (visibility_m, at_least, weather) from a raw METAR; None when unsure."""
    if not isinstance(raw, str) or not raw.strip():
        return None, None, None
    tokens = raw.strip().upper().split()
    i = 0
    if i < len(tokens) and tokens[i] in ("METAR", "SPECI"):
        i += 1
    if i < len(tokens) and re.fullmatch(r"[A-Z0-9]{4}", tokens[i]):
        i += 1
    if i < len(tokens) and re.fullmatch(r"\d{6}Z", tokens[i]):
        i += 1
    while i < len(tokens) and tokens[i] in ("COR", "AUTO", "AMD"):
        i += 1
    for j in range(i, len(tokens)):
        if tokens[j] in _STOP_WORDS:
            tokens = tokens[:j]
            break
    if i >= len(tokens) or not _WIND_RE.match(tokens[i]):
        return None, None, None
    i += 1
    if i < len(tokens) and _VAR_WIND_RE.match(tokens[i]):
        i += 1
    rest = tokens[i:]
    visibility_m = None
    at_least = None
    if rest and rest[0] == "CAVOK":
        visibility_m, at_least = 10000, True
    elif rest:
        m = _VIS_RE.match(rest[0])
        if m:
            value = int(m.group(1))
            if value == 9999:
                visibility_m, at_least = 10000, True
            else:
                visibility_m, at_least = value, False
    weather = None
    for tok in rest:
        wm = _WEATHER_RE.match(tok)
        if wm:
            weather = _WEATHER_WORDS[wm.group(1)]
            break
    return visibility_m, at_least, weather


def humidity_from_temp_dewpoint(temp_c, dewpoint_c):
    """Relative humidity (%) from temperature and dew point in degrees C (Magnus formula).

    Returns a whole percent clamped to 0..100, or None when either value is missing.
    """
    for v in (temp_c, dewpoint_c):
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
            return None
    if temp_c < -80 or temp_c > 60 or dewpoint_c < -100 or dewpoint_c > 60:
        return None
    if dewpoint_c > temp_c + 0.5:
        return 100
    a, b = 17.625, 243.04
    rh = 100.0 * math.exp((a * dewpoint_c) / (b + dewpoint_c) - (a * temp_c) / (b + temp_c))
    return int(max(0, min(100, round(rh))))
