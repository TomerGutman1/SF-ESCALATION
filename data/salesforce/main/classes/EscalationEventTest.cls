@IsTest
private class EscalationEventTest {
    // Made for this test only. It signs nothing that the desk accepts.
    private static final String TEST_KEY = 'MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQglMrfd02ChsU9sukV5UVu+SUlhLTg2XaOPiFCaqvxKrChRANCAAT+x1FIw39/bE1as5TQbof/dnZdWnBu+z5w9WumYAPgA2qgHyrWo6Hb01M8JTr/bnJipruNPbDF4EDkE/Y91DkV';

    private class Desk implements HttpCalloutMock {
        List<HttpRequest> requests = new List<HttpRequest>();
        Integer status = 200;

        public HttpResponse respond(HttpRequest request) {
            requests.add(request);
            HttpResponse response = new HttpResponse();
            response.setStatusCode(status);
            return response;
        }
    }

    private static Desk connect() {
        EscalationEvent.testSettings = new Escalation_Desk_Setting__mdt(
            Endpoint__c = 'https://desk.example/case-escalated', Publishable_Key__c = 'public', Signing_Key__c = TEST_KEY
        );
        Desk desk = new Desk();
        Test.setMock(HttpCalloutMock.class, desk);
        return desk;
    }

    @IsTest
    static void anEscalationSendsOneSignedEvent() {
        Desk desk = connect();
        Case c = new Case(Subject = 'Gateway stops', Status = 'New');
        insert c;
        Test.startTest();
        c.IsEscalated = true;
        update c;
        Test.stopTest();

        Assert.areEqual(1, desk.requests.size());
        HttpRequest request = desk.requests[0];
        Assert.isTrue(String.isNotBlank(request.getHeader('x-desk-signature')));
        Map<String, Object> body = (Map<String, Object>) JSON.deserializeUntyped(request.getBody());
        List<Object> events = (List<Object>) body.get('events');
        Assert.areEqual(1, events.size());
        String caseNumber = [SELECT CaseNumber FROM Case WHERE Id = :c.Id].CaseNumber;
        Assert.areEqual(caseNumber, ((Map<String, Object>) events[0]).get('case_number'));
    }

    @IsTest
    static void otherChangesSendNothing() {
        Desk desk = connect();
        Case c = new Case(Subject = 'Loaded as escalated', Status = 'New', IsEscalated = true);
        Test.startTest();
        insert c;
        c.Priority = 'High';
        update c;
        Test.stopTest();
        Assert.areEqual(0, desk.requests.size());
    }

    @IsTest
    static void aSaveWorksWhenTheDeskIsDownOrNotSetUp() {
        Desk desk = connect();
        desk.status = 500;
        Case c = new Case(Subject = 'Desk is down', Status = 'New');
        insert c;
        Test.startTest();
        c.IsEscalated = true;
        update c;
        Test.stopTest();
        Assert.areEqual(1, desk.requests.size());

        EscalationEvent.testSettings = null;
        update new Case(Id = c.Id, IsEscalated = false);
        update new Case(Id = c.Id, IsEscalated = true);
        Assert.isTrue([SELECT IsEscalated FROM Case WHERE Id = :c.Id].IsEscalated);
    }
}
