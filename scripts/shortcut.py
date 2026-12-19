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


def attach(ref):
    """A WFTextTokenAttachment: one whole action output, as content inputs take it."""
    return {
        "Value": {"OutputUUID": ref[0], "OutputName": ref[1], "Type": "ActionOutput"},
        "WFSerializationType": "WFTextTokenAttachment",
    }


def dictfield(pairs):
    # Must be WFDictionaryFieldValueItems: any other shape imports cleanly but
    # sends no headers and an empty body, so Access answers with its login page.
    return {
        "Value": {
            "WFDictionaryFieldValueItems": [
                {"WFItemType": 0, "WFKey": token(k), "WFValue": v} for k, v in pairs
            ],
        },
        "WFSerializationType": "WFDictionaryFieldValue",
    }


def action(ident: str, **params):
    return {"WFWorkflowActionIdentifier": ident, "WFWorkflowActionParameters": params}


u_text, u_split, u_title, u_note, u_date, u_fdate, u_key, u_hash, u_resp, u_body, u_if = [
    uid() for _ in range(11)
]

actions = [
    # Whatever was shared (or typed) as plain text.
    action(
        "is.workflow.actions.detect.text",
        UUID=u_text,
        WFInput={"Value": {"Type": "ExtensionInput"}, "WFSerializationType": "WFTextTokenAttachment"},
    ),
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
        WFInput=attach((u_split, "Split Text")),
    ),
    # The note is everything after the first line. Not "Items in Range": that
    # errors whenever the range runs past the end of the list.
    action(
        "is.workflow.actions.text.replace",
        UUID=u_note,
        WFInput=token((u_text, "Text")),
        WFReplaceTextFind=r"\A[^\r\n]*\R?",
        WFReplaceTextReplace="",
        WFReplaceTextRegularExpression=True,
    ),
    # Idempotency-Key: hash of the text plus the current minute, so a retry
    # within the minute dedupes but the same text captured later does not.
    action("is.workflow.actions.date", UUID=u_date, WFDateActionMode="Current Date"),
    action(
        "is.workflow.actions.format.date",
        UUID=u_fdate,
        WFDateFormatStyle="Custom",
        WFDateFormat="yyyyMMddHHmm",
        WFInput=attach((u_date, "Current Date")),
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
        WFInput=attach((u_key, "Text")),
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
                ("Idempotency-Key", token((u_hash, "Hash"))),
                ("Content-Type", token("application/json")),
            ]
        ),
        WFJSONValues=dictfield(
            [
                ("title", token((u_title, "Item from List"))),
                ("note", token((u_note, "Updated Text"))),
                ("source", token("shortcut")),
            ]
        ),
    ),
    # Get Contents of URL never fails on an HTTP status, and a rejected service
    # token gets Access's login page with a 200. Only a created item counts.
    action(
        "is.workflow.actions.gettext",
        UUID=u_body,
        WFTextActionText=token((u_resp, "Contents of URL")),
    ),
    action(
        "is.workflow.actions.conditional",
        GroupingIdentifier=u_if,
        WFControlFlowMode=0,
        WFCondition=99,  # contains
        WFConditionalActionString="created_by",
        WFInput={"Type": "Variable", "Variable": attach((u_body, "Text"))},
    ),
    action(
        "is.workflow.actions.notification",
        WFNotificationActionSound=False,
        WFNotificationActionBody=token("Added: ", (u_title, "Item from List")),
    ),
    action("is.workflow.actions.conditional", GroupingIdentifier=u_if, WFControlFlowMode=1),
    # A failed capture must not lose the text.
    action("is.workflow.actions.setclipboard", WFInput=attach((u_text, "Text"))),
    action(
        "is.workflow.actions.alert",
        WFAlertActionTitle="Not added",
        WFAlertActionMessage=token(
            "Tasks didn't accept it, so the text is on your clipboard.\n\n", (u_body, "Text")
        ),
        WFAlertActionCancelButtonShown=False,
    ),
    action(
        "is.workflow.actions.conditional",
        UUID=uid(),
        GroupingIdentifier=u_if,
        WFControlFlowMode=2,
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
