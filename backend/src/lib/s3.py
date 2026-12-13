from __future__ import annotations

import os
import boto3

_s3 = boto3.client("s3")


def build_object_key(
    society_id: str,
    role_id: str,
    handover_id: str,
    doc_id: str,
    sanitized_name: str,
) -> str:
    return (
        f"society/{society_id}/role/{role_id}/handover/{handover_id}/"
        f"{doc_id}-{sanitized_name}"
    )


def create_presigned_put(key: str, content_type: str, expires_in: int = 300) -> str:
    params: dict[str, str] = {
        "Bucket": os.environ["BUCKET_NAME"],
        "Key": key,
        "ContentType": content_type,
    }
    kms_key_id = os.environ.get("KMS_KEY_ID")
    if kms_key_id:
        params["ServerSideEncryption"] = "aws:kms"
        params["SSEKMSKeyId"] = kms_key_id
    return _s3.generate_presigned_url(
        "put_object",
        Params=params,
        ExpiresIn=expires_in,
    )


def create_presigned_get(key: str, expires_in: int = 300) -> str:
    return _s3.generate_presigned_url(
        "get_object",
        Params={
            "Bucket": os.environ["BUCKET_NAME"],
            "Key": key,
        },
        ExpiresIn=expires_in,
    )


def delete_object(key: str) -> None:
    _s3.delete_object(Bucket=os.environ["BUCKET_NAME"], Key=key)
