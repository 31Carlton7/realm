# Read by every python3 a live check starts (live-checks.mjs puts this folder on PYTHONPATH).
# `python3 -m http.server` looks up the name of its address before it listens, and on GitHub's Macs that
# lookup can take 35 s, from the second server in a job on. The name is only printed, so the address will do.
import socket

socket.getfqdn = lambda name="": name or socket.gethostname()
