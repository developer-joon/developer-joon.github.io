"""Deterministic HTTPS boundary fixture: injectable DNS, connect and TLS."""
import socket


class Socket:
    def __init__(self, response):
        self.response = response
        self.request = b''
        self.closed = False
    def settimeout(self, timeout):
        self.timeout = timeout
    def sendall(self, data):
        self.request += data
    def recv(self, size):
        data, self.response = self.response[:size], self.response[size:]
        return data
    def close(self):
        self.closed = True


class Fixture:
    def __init__(self, *responses):
        self.responses = list(responses)
        self.sockets = []
        self.hosts = []
        self.addresses = []
    def resolve(self, host):
        self.hosts.append(host)
        return ['8.8.8.8']
    def connect(self, address, timeout):
        self.addresses.append(address)
        sock = Socket(self.responses.pop(0))
        self.sockets.append(sock)
        return sock
    def tls(self, sock, hostname):
        assert hostname == self.hosts[-1]
        return sock
    def fetch(self, url='https://example.com/path?q=1', **kwargs):
        from scripts.operator_benefits.evidence_v3_transport import fetch
        return fetch(url, resolver=self.resolve, connect=self.connect, tls=self.tls, **kwargs)


def response(body=b'This is substantive public evidence for employees.', *, status='200 OK', headers=None):
    headers = headers if headers is not None else [('Content-Type', 'text/plain')]
    return (('HTTP/1.1 ' + status + '\r\n' + ''.join(k + ': ' + v + '\r\n' for k, v in headers) + '\r\n').encode('ascii') + body)
