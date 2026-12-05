import http.client
import threading
import unittest
from unittest.mock import patch

import server


def send_preflight(origin, requested_method="POST"):
    with patch.object(server, "ALLOWED_CORS_ORIGINS", frozenset({
        "https://ilzeroli.github.io",
    })):
        with server.ReusableTCPServer(("127.0.0.1", 0), server.OptimizedHandler) as httpd:
            worker = threading.Thread(target=httpd.handle_request)
            worker.start()
            connection = http.client.HTTPConnection("127.0.0.1", httpd.server_address[1])
            connection.request(
                "OPTIONS",
                "/api/openai/hud-summary",
                headers={
                    "Origin": origin,
                    "Access-Control-Request-Method": requested_method,
                    "Access-Control-Request-Headers": "content-type",
                },
            )
            response = connection.getresponse()
            body = response.read()
            headers = dict(response.getheaders())
            connection.close()
            worker.join(timeout=2)
            return response.status, headers, body


class CorsHeaderTests(unittest.TestCase):
    def test_allowed_origin_is_reflected(self):
        with patch.object(server, "ALLOWED_CORS_ORIGINS", frozenset({
            "https://ilzeroli.github.io",
        })):
            self.assertEqual(
                server._cors_headers("https://ilzeroli.github.io"),
                {
                    "Vary": "Origin",
                    "Access-Control-Allow-Origin": "https://ilzeroli.github.io",
                },
            )

    def test_unlisted_origin_is_not_allowed(self):
        with patch.object(server, "ALLOWED_CORS_ORIGINS", frozenset({
            "https://ilzeroli.github.io",
        })):
            self.assertEqual(
                server._cors_headers("https://attacker.example"),
                {"Vary": "Origin"},
            )

    def test_no_origin_does_not_add_allow_origin(self):
        self.assertEqual(server._cors_headers(None), {"Vary": "Origin"})

    def test_allowed_origin_can_preflight_json_post(self):
        status, headers, _ = send_preflight("https://ilzeroli.github.io")

        self.assertEqual(status, 204)
        self.assertEqual(
            headers["Access-Control-Allow-Origin"],
            "https://ilzeroli.github.io",
        )
        self.assertEqual(headers["Access-Control-Allow-Methods"], "GET, POST, OPTIONS")

    def test_unlisted_origin_preflight_is_rejected(self):
        status, headers, _ = send_preflight("https://attacker.example")

        self.assertEqual(status, 403)
        self.assertNotIn("Access-Control-Allow-Origin", headers)


if __name__ == "__main__":
    unittest.main()
