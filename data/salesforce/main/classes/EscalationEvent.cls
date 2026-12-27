/**
 * Sends signed events to the escalation desk, after the save and outside its transaction.
 * An event keeps its id when it is sent again, so the desk can tell a repeat from a new escalation.
 */
public without sharing class EscalationEvent implements Queueable, Database.AllowsCallouts {
    private static final Integer MAX_TRIES = 5;
    private final List<Map<String, String>> events;
    private final Integer attempt;

    private EscalationEvent(List<Map<String, String>> events, Integer attempt) {
        this.events = events;
        this.attempt = attempt;
    }

    public static void send(List<Case> cases) {
        // Without settings, for example before the setup is complete, a save must still work.
        if (settings() == null || Limits.getQueueableJobs() >= Limits.getLimitQueueableJobs()) {
            return;
        }
        List<Map<String, String>> events = new List<Map<String, String>>();
        for (Case c : cases) {
            events.add(new Map<String, String>{
                'id' => c.Id + ':' + c.LastModifiedDate.getTime(),
                'case_number' => c.CaseNumber
            });
        }
        System.enqueueJob(new EscalationEvent(events, 1));
    }

    public void execute(QueueableContext context) {
        Integer status;
        try {
            status = new Http().send(buildRequest()).getStatusCode();
        } catch (System.CalloutException problem) {
            status = 0;
        }
        if (status == 200) {
            return;
        }
        System.debug(LoggingLevel.ERROR, 'Escalation desk answered ' + status + ' on try ' + attempt);
        if (attempt < MAX_TRIES && !Test.isRunningTest()) {
            // Wait 1, 2, 4 and 8 minutes. Each try is signed again, because the desk refuses an old message.
            System.enqueueJob(new EscalationEvent(events, attempt + 1), (Integer) Math.pow(2, attempt - 1));
        }
    }

    @TestVisible
    private HttpRequest buildRequest() {
        Escalation_Desk_Setting__mdt setting = settings();
        String body = JSON.serialize(new Map<String, Object>{
            'sent_at' => Datetime.now().formatGmt('yyyy-MM-dd\'T\'HH:mm:ss\'Z\''),
            'events' => events
        });
        Blob signature = Crypto.sign(
            'ECDSA-SHA256-P1363', Blob.valueOf(body), EncodingUtil.base64Decode(setting.Signing_Key__c)
        );
        HttpRequest request = new HttpRequest();
        request.setEndpoint(setting.Endpoint__c);
        request.setMethod('POST');
        request.setTimeout(30000);
        request.setHeader('Content-Type', 'application/json');
        request.setHeader('apikey', setting.Publishable_Key__c);
        request.setHeader('x-desk-signature', EncodingUtil.base64Encode(signature));
        request.setBody(body);
        return request;
    }

    @TestVisible
    private static Escalation_Desk_Setting__mdt testSettings;

    private static Escalation_Desk_Setting__mdt settings() {
        // A test never uses the real key.
        return Test.isRunningTest() ? testSettings : Escalation_Desk_Setting__mdt.getInstance('Main');
    }
}
