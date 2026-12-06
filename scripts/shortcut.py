"""Generate the unsigned "Add Task" Shortcut (docs/capture.md).

    python3 scripts/shortcut.py "Add Task.unsigned.shortcut"

Reads the capture service token from OpenBao at run time (needs a
`bao login -method=oidc`), so the credentials live only in the generated file.
Never commit the output. Sign it with `shortcuts sign -m anyone` before
importing; see docs/capture.md.
"""

import os
import plistlib
import subprocess
import sys
import uuid

KV_PATH = "cloudflare/access-service-tokens/tasks-capture"


def bao(field: str) -> str:
    # Placeholder override so the plist format can be checked without secrets.
    if os.environ.get("SHORTCUT_PLACEHOLDER"):
        return f"placeholder-{field}"
    env = {"BAO_ADDR": "https://openbao.cmdcentral.xyz", **os.environ}
    return subprocess.check_output(
        ["bao", "kv", "get", "-mount=kv", f"-field={field}", KV_PATH], env=env, text=True
    ).strip()


CLIENT_ID = bao("client_id")
CLIENT_SECRET = bao("client_secret")
ACTOR = "braxton@cmdcentral.xyz"
URL = "https://tasks.cmdcentral.net/api/v1/items"
OBJ = "￼"  # object replacement char: where a magic variable sits in text


def uid() -> str:
    return str(uuid.uuid4()).upper()


def token(*parts):
    """A WFTextTokenString. parts: str literal or (uuid, output name) refs."""
    s = ""
    att: dict[str, dict[str, str]] = {}
    for p in parts:
        if isinstance(p, str):
            s += p
        else:
            att["{%d, 1}" % len(s)] = {"OutputUUID": p[0], "OutputName": p[1], "Type": "ActionOutput"}
            s += OBJ
    v = {"string": s}
    if att:
        v["attachmentsByRange"] = att
    return {"Value": v, "WFSerializationType": "WFTextTokenString"}


def dictfield(pairs):
    return {
        "Value": {
            "WFDictionaryFieldValue": True,
            "Value": [{"WFItemType": 0, "WFKey": token(k), "WFValue": v} for k, v in pairs],
        },
        "WFSerializationType": "WFDictionaryFieldValue",
    }


def action(ident: str, **params):
    return {"WFWorkflowActionIdentifier": ident, "WFWorkflowActionParameters": params}


u_text, u_split, u_title, u_rest, u_note, u_date, u_fdate, u_key, u_hash, u_resp = [
    uid() for _ in range(10)
]

actions = [
    # Whatever was shared (or typed) as plain text.
    action("is.workflow.actions.detect.text", UUID=u_text),
    # First line is the title, any remaining lines are the note.
    action(
        "is.workflow.actions.text.split",
        UUID=u_split,
        WFTextSeparator="New Lines",
        text=token((u_text, "Text")),
    ),
    action(
        "is.workflow.actions.getitemfromlist",
        UUID=u_title,
        WFItemSpecifier="First Item",
        WFInput=token((u_split, "Split Text")),
    ),
    action(
        "is.workflow.actions.getitemfromlist",
        UUID=u_rest,
        WFItemSpecifier="Items in Range",
        WFItemRangeStart=2,
        WFItemRangeEnd=999,
        WFInput=token((u_split, "Split Text")),
    ),
    action(
        "is.workflow.actions.text.combine",
        UUID=u_note,
        WFTextSeparator="New Lines",
        text=token((u_rest, "Items from List")),
    ),
    # Idempotency-Key: hash of the text plus the current minute, so a retry
    # within the minute dedupes but the same text captured later does not.
    action("is.workflow.actions.date", UUID=u_date, WFDateActionMode="Current Date"),
    action(
        "is.workflow.actions.format.date",
        UUID=u_fdate,
        WFDateFormatStyle="Custom",
        WFDateFormat="yyyyMMddHHmm",
        WFInput=token((u_date, "Current Date")),
    ),
    action(
        "is.workflow.actions.gettext",
        UUID=u_key,
        WFTextActionText=token((u_text, "Text"), "|", (u_fdate, "Formatted Date")),
    ),
    action(
        "is.workflow.actions.hash",
        UUID=u_hash,
        WFHashType="SHA256",
        WFInput=token((u_key, "Text")),
    ),
    action(
        "is.workflow.actions.downloadurl",
        UUID=u_resp,
        WFURL=URL,
        WFHTTPMethod="POST",
        WFHTTPBodyType="JSON",
        ShowHeaders=True,
        WFHTTPHeaders=dictfield(
            [
                ("CF-Access-Client-Id", token(CLIENT_ID)),
                ("CF-Access-Client-Secret", token(CLIENT_SECRET)),
                ("X-Actor", token(ACTOR)),
                ("Idempotency-Key", token((u_hash, "Hash"))),
                ("Content-Type", token("application/json")),
            ]
        ),
        WFJSONValues=dictfield(
            [
                ("title", token((u_title, "Item from List"))),
                ("note", token((u_note, "Combined Text"))),
                ("source", token("shortcut")),
            ]
        ),
    ),
    action(
        "is.workflow.actions.notification",
        WFNotificationActionSound=False,
        WFNotificationActionBody=token("Added: ", (u_title, "Item from List")),
    ),
]

wf = {
    "WFWorkflowActions": actions,
    "WFWorkflowClientVersion": "2605.0.5",
    "WFWorkflowMinimumClientVersion": 900,
    "WFWorkflowMinimumClientVersionString": "900",
    "WFWorkflowIcon": {"WFWorkflowIconStartColor": 4282601983, "WFWorkflowIconGlyphNumber": 59511},
    "WFWorkflowImportQuestions": [],
    "WFWorkflowTypes": ["ActionExtension"],
    "WFWorkflowInputContentItemClasses": [
        "WFStringContentItem",
        "WFURLContentItem",
        "WFSafariWebPageContentItem",
        "WFArticleContentItem",
        "WFRichTextContentItem",
    ],
    "WFWorkflowOutputContentItemClasses": [],
    "WFWorkflowHasShortcutInputVariables": True,
    "WFWorkflowHasOutputFallback": False,
    # Run from Siri or the Home Screen with nothing shared: ask for the text.
    "WFWorkflowNoInputBehavior": {
        "Name": "WFWorkflowNoInputBehaviorAskForInput",
        "Parameters": {"ItemClass": "WFStringContentItem"},
    },
}

out = sys.argv[1]
with open(out, "wb") as f:
    plistlib.dump(wf, f)
print("wrote", out)
