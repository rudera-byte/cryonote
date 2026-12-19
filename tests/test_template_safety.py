import os
import unittest

TEMPLATE_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "aws", "template.yaml")


class TestTemplateSafety(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(TEMPLATE_PATH, "r", encoding="utf-8") as f:
            cls.text = f.read()

    def test_no_wildcard_bedrock_resource(self):
        self.assertNotIn("Action: [bedrock:InvokeModel]\n                Resource: '*'", self.text)
        self.assertIn("foundation-model/amazon.nova-*", self.text)

    def test_s3_public_access_blocked_and_encrypted(self):
        self.assertIn("BlockPublicAcls: true", self.text)
        self.assertIn("BlockPublicPolicy: true", self.text)
        self.assertIn("SSEAlgorithm: AES256", self.text)

    def test_dynamodb_pitr_enabled(self):
        self.assertIn("PointInTimeRecoveryEnabled: true", self.text)

    def test_api_gateway_throttling_configured(self):
        self.assertIn("ThrottlingBurstLimit:", self.text)
        self.assertIn("ThrottlingRateLimit:", self.text)

    def test_step_functions_retry_and_weather_source(self):
        self.assertIn('"Retry":', self.text)
        self.assertIn('"weather_source.$": "$.weather_source"', self.text)


if __name__ == "__main__":
    unittest.main()
