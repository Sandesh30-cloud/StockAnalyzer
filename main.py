"""Run the local API with python3 main.py or python3 -m uvicorn main:app."""

import uvicorn

from backend.main import app

if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8000)
