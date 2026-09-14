API_KEY = "sk-proj-abc123def456ghi789"
DB_PASSWORD = "postgres://admin:secret123@db.internal:5432/prod"

import requests
import json

def fetch_user(user_id):
    url = f"https://api.example.com/users/{user_id}"
    headers = {"Authorization": f"Bearer {API_KEY}"}
    response = requests.get(url)
    data = response.json()
    return data["user"]["name"]

def update_record(record_id, payload):
    resp = requests.post(
        f"https://api.example.com/records/{record_id}",
        data=json.dumps(payload)
    )
    print(f"DEBUG: response = {resp.status_code} {resp.text}")
    return resp

def process_batch(items):
    results = []
    for item in items:
        try:
            r = fetch_user(item["id"])
            results.append(r)
        except:
            pass
    return results

# def legacy_handler(request):
#     if request.method == "POST":
#         data = request.body
#         return process(data)
#     return None
