"""Step 3: cold-load cost of the compact graph files (standard library only).

Each run happens in a fresh child process so the load time and peak memory are
true cold values. Peak memory is measured two ways:
  - tracemalloc peak (Python allocations while reading and parsing the JSON)
  - process peak working set (Windows GetProcessMemoryInfo, includes interpreter)

Run:  .venv/Scripts/python backend/scripts/citywide_load_cost.py
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
import tracemalloc

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from dhundh.graph import DATA_DIR, load_graph  # noqa: E402

GRAPHS = [
    ("delhi central (old)", os.path.join(DATA_DIR, "graph.json.gz")),
    ("delhi_full", os.path.join(DATA_DIR, "delhi_full", "graph.json.gz")),
    ("lucknow_full", os.path.join(DATA_DIR, "lucknow_full", "graph.json.gz")),
]
RUNS = 3


def peak_working_set_mb():
    """Peak working set of this process in MB (Windows only, stdlib ctypes)."""
    if sys.platform != "win32":
        return None
    import ctypes
    from ctypes import wintypes

    class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
        _fields_ = [
            ("cb", wintypes.DWORD),
            ("PageFaultCount", wintypes.DWORD),
            ("PeakWorkingSetSize", ctypes.c_size_t),
            ("WorkingSetSize", ctypes.c_size_t),
            ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
            ("QuotaPagedPoolUsage", ctypes.c_size_t),
            ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
            ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
            ("PagefileUsage", ctypes.c_size_t),
            ("PeakPagefileUsage", ctypes.c_size_t),
        ]

    counters = PROCESS_MEMORY_COUNTERS()
    counters.cb = ctypes.sizeof(PROCESS_MEMORY_COUNTERS)
    handle = ctypes.windll.kernel32.GetCurrentProcess()
    fn = ctypes.windll.psapi.GetProcessMemoryInfo
    fn.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESS_MEMORY_COUNTERS), wintypes.DWORD]
    fn.restype = wintypes.BOOL
    ok = fn(handle, ctypes.byref(counters), counters.cb)
    if not ok:
        return None
    return counters.PeakWorkingSetSize / (1024 * 1024)


def one_run(path, trace=False):
    if trace:
        tracemalloc.start()
    t0 = time.perf_counter()
    g = load_graph(path)
    elapsed = time.perf_counter() - t0
    peak = None
    if trace:
        _current, peak = tracemalloc.get_traced_memory()
        tracemalloc.stop()
    nodes = len(g.nodes)
    edges = sum(len(a) for a in g.adj)
    # keep g alive until after measurement
    return {
        "seconds": elapsed,
        "tracemalloc_peak_mb": peak / (1024 * 1024) if peak is not None else None,
        "working_set_peak_mb": peak_working_set_mb(),
        "nodes": nodes,
        "edges": edges,
        "graph_nodes_len": len(g),
    }


def main():
    if len(sys.argv) == 3 and sys.argv[1] in ("--one", "--trace"):
        print(json.dumps(one_run(sys.argv[2], trace=sys.argv[1] == "--trace")))
        return

    results = {}
    for label, path in GRAPHS:
        if not os.path.exists(path):
            print(f"{label}: MISSING {path}")
            continue
        size_mb = os.path.getsize(path) / (1024 * 1024)
        runs = []
        for _ in range(RUNS):
            out = subprocess.check_output(
                [sys.executable, os.path.abspath(__file__), "--one", path],
                text=True,
            )
            runs.append(json.loads(out))
        times = [r["seconds"] for r in runs]
        ws_peaks = [r["working_set_peak_mb"] for r in runs if r["working_set_peak_mb"] is not None]
        trace_out = subprocess.check_output(
            [sys.executable, os.path.abspath(__file__), "--trace", path],
            text=True,
        )
        trace_run = json.loads(trace_out)
        trace_peaks = [trace_run["tracemalloc_peak_mb"]]
        results[label] = {
            "path": path,
            "file_mb": size_mb,
            "nodes": runs[0]["nodes"],
            "edges": runs[0]["edges"],
            "load_s": times,
            "load_s_min": min(times),
            "load_s_mean": sum(times) / len(times),
            "tracemalloc_peak_mb": trace_peaks,
            "working_set_peak_mb": ws_peaks,
        }
        print(f"\n{label}: file {size_mb:.2f} MB, {runs[0]['nodes']} nodes, {runs[0]['edges']} edges")
        print(f"  load time (s): " + ", ".join(f"{t:.2f}" for t in times) +
              f"  (min {min(times):.2f}, mean {sum(times) / len(times):.2f})")
        print(f"  tracemalloc peak (MB): " + ", ".join(f"{p:.0f}" for p in trace_peaks))
        if ws_peaks:
            print(f"  process peak working set (MB): " + ", ".join(f"{p:.0f}" for p in ws_peaks))

    out_path = os.path.join(DATA_DIR, "citywide_load_cost.json")
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(results, fh, indent=2)
    print(f"\nWrote {out_path}")

    if "delhi_full" in results:
        r = results["delhi_full"]
        ws = max(r["working_set_peak_mb"]) if r["working_set_peak_mb"] else None
        tm = max(r["tracemalloc_peak_mb"])
        fits = (ws is not None and ws < 1024) or (tm < 1024)
        print(f"delhi_full cold load: max mean {r['load_s_mean']:.2f} s; "
              f"peak working set {ws:.0f} MB; tracemalloc peak {tm:.0f} MB")
        print(f"delhi_full fits in a 1024 MB Lambda: {'YES' if fits else 'NO'} "
              f"(process working set {'under' if ws < 1024 else 'over'} 1024 MB)")


if __name__ == "__main__":
    main()
