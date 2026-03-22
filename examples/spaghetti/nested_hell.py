# nested_hell.py — intentionally terrible code for testing dissonance
# deep nesting, circular deps, dead code, branching chaos

def parse_data(raw):
    if raw:
        if isinstance(raw, str):
            if raw.startswith("{"):
                if len(raw) > 2:
                    data = validate_json(raw)
                    if data:
                        if "type" in data:
                            if data["type"] == "event":
                                result = process_event(data)
                                if result:
                                    if result.get("status") == "ok":
                                        return transform_output(result)
                                    else:
                                        return handle_error(result)
                                else:
                                    return None
                            elif data["type"] == "command":
                                return process_command(data)
                            else:
                                return None
                        else:
                            return None
                    else:
                        return None
                else:
                    return None
            else:
                return None
        else:
            return None
    else:
        return None


def validate_json(text):
    import json
    try:
        data = json.loads(text)
        result = check_schema(data)
        return data if result else None
    except:
        return None


def check_schema(data):
    if "type" in data:
        if "payload" in data:
            valid = validate_json(str(data["payload"]))  # circular!
            return valid is not None
    return False


def process_event(event):
    enriched = enrich_data(event)
    logged = log_event(enriched)
    result = transform_output(logged)
    validated = validate_json(str(result))  # circular again
    return validated


def process_command(cmd):
    if cmd.get("action") == "restart":
        result = parse_data(str(cmd))  # circular: calls back to parse_data
        return result
    return {"status": "unknown"}


def enrich_data(data):
    data["enriched"] = True
    data["timestamp"] = __import__("time").time()
    return data


def log_event(event):
    print(f"EVENT: {event}")
    return event


def transform_output(data):
    if isinstance(data, dict):
        return {k: str(v) for k, v in data.items()}
    return data


def handle_error(result):
    return {"error": True, "original": result}


# Dead code — never called
def unused_helper_a():
    return 42

def unused_helper_b():
    return unused_helper_a() + 1

def unused_helper_c():
    pass

def debug_dump():
    """Left over from debugging, never removed."""
    import pprint
    pprint.pprint({"debug": True})
