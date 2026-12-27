"""The part that the Claude app starts: a server for the Model Context Protocol on standard input and output, one JSON message a line.
It passes every request on to Quartet Theory on the same computer and holds no music logic. plugin.py packs it with tools.json and
version.txt beside it. It needs nothing but Python, and the app brings one along."""
import http.client, json, os, pathlib, re, sys, threading

HERE = pathlib.Path(__file__).resolve().parent
PORTS = [int(os.environ["QUARTET_THEORY_PORT"])] if "QUARTET_THEORY_PORT" in os.environ else [8765, 8791, 8792, 8793]  # see desktop/src/Server.cs
# The versions of the protocol that work the same way here. The newest one is offered to anyone who asks for another.
VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]
NOT_RUNNING = "Quartet Theory is not running on this computer. Ask the person to start it and open the song."
CLOSED = "Quartet Theory was closed before it answered. If this was a change, read the song again before you repeat it."
UPDATE = "QuartetTheoryUpdate"  # desktop/installer.nsi sets this event
writing = threading.Lock()


class Refused(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def fetch(port, method, path, body=None, timeout=3):
    """(status, JSON) from the app"""
    link = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    try:
        link.request(method, path, None if body is None else json.dumps(body).encode(), {"Content-Type": "application/json"} if body is not None else {})
        answer = link.getresponse()
        return answer.status, json.loads(answer.read())
    finally: link.close()


def find_app():
    for port in PORTS:
        try:
            status, about = fetch(port, "GET", "/api/app")
            if status == 200 and about.get("assistant"): return port
        except (OSError, ValueError, AttributeError, http.client.HTTPException): pass  # nothing there, or another program
    return None


def packed(): return json.loads((HERE / "tools.json").read_text(encoding="utf-8"))


def tools():
    """The running app may be newer than this file, so its own list comes first."""
    port = find_app()
    if port:
        try: return fetch(port, "GET", "/api/assistant/tools")[1]["tools"]
        except (OSError, ValueError, KeyError, http.client.HTTPException): pass
    return packed()["tools"]


def failed(text): return dict(content=[dict(type="text", text=text)], isError=True)


def call(tool, arguments):
    port = find_app()
    if not port: return failed(NOT_RUNNING)
    try: status, body = fetch(port, "POST", "/api/assistant/requests", dict(tool=tool, arguments=arguments), timeout=300)
    except (OSError, ValueError, http.client.HTTPException): return failed(CLOSED)
    if status != 200: return failed((body.get("problem") or {}).get("message") or "Quartet Theory could not answer.")
    pictures = [re.fullmatch(r"data:(image/\w+);base64,(.*)", p, re.S) for p in body.get("pictures") or []]
    content = [dict(type="text", text=str(body.get("text", "")))] + [dict(type="image", mimeType=p[1], data=p[2]) for p in pictures if p]
    return dict(content=content) | (dict(isError=True) if body.get("failed") else {})


def handle(method, params):
    if method == "initialize":
        asked = params.get("protocolVersion")
        return dict(protocolVersion=asked if asked in VERSIONS else VERSIONS[0], capabilities=dict(tools={}), instructions=packed()["instructions"],
                    serverInfo=dict(name="quartet-theory", title="Quartet Theory", version=(HERE / "version.txt").read_text(encoding="utf-8").strip()))
    if method == "ping": return {}
    if method == "tools/list": return dict(tools=tools())
    if method == "tools/call":
        if not isinstance(params.get("name"), str): raise Refused(-32602, "The name of the tool is missing.")
        return call(params["name"], params.get("arguments") or {})
    raise Refused(-32601, f"There is no method {method}.")


def send(**message):
    with writing:
        sys.stdout.buffer.write(json.dumps(dict(jsonrpc="2.0") | message).encode() + b"\n")
        sys.stdout.buffer.flush()


def answer(message):
    try: send(id=message["id"], result=handle(message["method"], message.get("params") or {}))
    except Refused as e: send(id=message["id"], error=dict(code=e.code, message=str(e)))
    except Exception: send(id=message["id"], error=dict(code=-32603, message="Something went wrong in the Quartet Theory plugin."))


def end_for_an_update():
    """This runs with the app's own Python for as long as the Claude app is open, and Windows can't replace a program that runs."""
    import ctypes
    windows = ctypes.WinDLL("kernel32")
    windows.CreateEventW.restype = ctypes.c_void_p
    event = windows.CreateEventW(None, True, False, ctypes.c_wchar_p(UPDATE))
    if event and windows.WaitForSingleObject(ctypes.c_void_p(event), ctypes.c_uint32(0xFFFFFFFF)) == 0: os._exit(0)


def main():
    if os.name == "nt": threading.Thread(target=end_for_an_update, daemon=True).start()
    for line in sys.stdin.buffer:
        if not line.strip(): continue
        try: message = json.loads(line)
        except ValueError:
            send(id=None, error=dict(code=-32700, message="This is not JSON."))
            continue
        if not isinstance(message, dict) or message.get("id") is None or not isinstance(message.get("method"), str): continue  # a notification, or an answer to nothing
        # Singing and reading take a while, and other questions are answered meanwhile.
        threading.Thread(target=answer, args=(message,), daemon=True).start()


if __name__ == "__main__": main()
